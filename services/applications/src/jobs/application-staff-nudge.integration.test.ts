// Real-Postgres coverage for the staff inactivity nudge (ADS-1463).
//
// application-staff-nudge.test.ts runs the job against a scripted mock
// client, which can't show which rows the SQL actually selects. These tests
// submit applications through the real handlers (so the read-model row is
// whatever projectReadModel writes), then age the row and run the job.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see
// docs/testing.md for how to run these locally and in CI.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  APPLICATIONS_CREATE,
  APPLICATIONS_PROCESS,
  APPLICATIONS_UPDATE,
  type RescueId,
  type UserId,
} from '@adopt-dont-shop/lib.types';
import {
  createTestDatabase,
  makeNatsDouble,
  testPrincipal,
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from '../grpc/adapter.js';
import { makeStartDraft, makeSubmitDraft } from '../grpc/handlers.js';
import { updateHomeVisit } from '../grpc/home-visit-handlers.js';
import type { PetsClient } from '../grpc/pets-client.js';
import { updateReferenceCheck } from '../grpc/reference-check-handlers.js';
import { addTimelineNote } from '../grpc/timeline-notes-handlers.js';
import { sendApplicationStaffNudges } from './application-staff-nudge.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

const RESCUE_ID = randomUUID();
const NUDGE_OPTIONS = { inactivityDays: 3, batchSize: 200 } as const;

// randomUUID() returns a plain string; UserId is a branded string with no
// runtime representation, so a cast is the only way to construct one.
const makeAdopter = () =>
  testPrincipal({
    userId: randomUUID() as UserId,
    roles: ['adopter'],
    permissions: [APPLICATIONS_CREATE, APPLICATIONS_UPDATE],
  });

// randomUUID() and RESCUE_ID are plain strings; UserId/RescueId are branded
// strings with no runtime representation, so casts are the only way to build them.
const rescueStaff = testPrincipal({
  userId: randomUUID() as UserId,
  roles: ['rescue_staff'],
  rescueId: RESCUE_ID as RescueId,
  permissions: [APPLICATIONS_PROCESS, APPLICATIONS_UPDATE],
});

// Only getPet is used by StartDraft; the cast is for the unused gRPC surface.
const petsClient = { getPet: vi.fn().mockResolvedValue({ pet: { rescueId: RESCUE_ID } }) };
const startDraft = makeStartDraft(petsClient as unknown as PetsClient);
const submitDraft = makeSubmitDraft(petsClient as unknown as PetsClient);

const submitApplication = async (deps: HandlerDeps): Promise<string> => {
  const adopter = makeAdopter();
  const draft = await startDraft(deps, adopter, {
    adopterId: adopter.userId,
    petId: randomUUID(),
  });
  const applicationId = draft.application?.applicationId ?? '';
  await submitDraft(deps, adopter, {
    applicationId,
    expectedVersion: draft.application?.version ?? 0,
  });
  return applicationId;
};

const ageApplication = async (
  pool: HandlerDeps['pool'],
  applicationId: string,
  ages: { createdDaysAgo: number; lastActivityDaysAgo: number }
): Promise<void> => {
  await pool.query(
    `UPDATE applications
        SET created_at = now() - ($2 || ' days')::interval,
            updated_at = now() - ($3 || ' days')::interval
      WHERE application_id = $1`,
    [applicationId, ages.createdDaysAgo, ages.lastActivityDaysAgo]
  );
};

const wasNudged = async (pool: HandlerDeps['pool'], applicationId: string): Promise<boolean> => {
  const { rows } = await pool.query<{ last_nudged_at: Date | null }>(
    `SELECT last_nudged_at FROM applications WHERE application_id = $1`,
    [applicationId]
  );
  return rows[0]?.last_nudged_at !== null;
};

describe.skipIf(!process.env.DATABASE_URL)('sendApplicationStaffNudges (real Postgres)', () => {
  // One migrated schema for the file: creating and migrating it per test took
  // most of each test's 10 s timeout and overran it on loaded CI runners.
  // The nudge job scans every application, so each test starts from empty tables
  // (home visits, reference checks and timeline notes go with applications).
  let db: TestDatabase;
  let deps: HandlerDeps;
  beforeAll(async () => {
    db = await createTestDatabase(DB_OPTIONS);
    deps = { pool: db.pool, nats: makeNatsDouble().connection };
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });
  beforeEach(async () => {
    await db.pool.query('TRUNCATE applications, application_events, event_outbox CASCADE');
  });

  it('nudges an application submitted through the service once it has been idle past the threshold', async () => {
    const { pool } = db;
    const applicationId = await submitApplication(deps);
    await ageApplication(pool, applicationId, { createdDaysAgo: 5, lastActivityDaysAgo: 5 });

    const res = await sendApplicationStaffNudges(deps, NUDGE_OPTIONS);

    expect(res.nudgedCount).toBe(1);
    expect(await wasNudged(pool, applicationId)).toBe(true);
  });

  it('does not nudge an old application that staff acted on recently', async () => {
    const { pool } = db;
    const applicationId = await submitApplication(deps);
    await ageApplication(pool, applicationId, { createdDaysAgo: 10, lastActivityDaysAgo: 1 });

    const res = await sendApplicationStaffNudges(deps, NUDGE_OPTIONS);

    expect(res.nudgedCount).toBe(0);
    expect(await wasNudged(pool, applicationId)).toBe(false);
  });

  // Staff actions that only write their own table (not the application row)
  // still count as activity on the application.
  const staffActions: Array<[string, (deps: HandlerDeps, applicationId: string) => Promise<void>]> =
    [
      [
        'reschedules a home visit',
        async (deps, applicationId) => {
          const visitId = randomUUID();
          await deps.pool.query(
            `INSERT INTO home_visits (visit_id, application_id, scheduled_date, scheduled_time,
                                      created_at, updated_at)
             VALUES ($1, $2, CURRENT_DATE + 7, '10:00', now() - interval '5 days',
                     now() - interval '5 days')`,
            [visitId, applicationId]
          );
          await updateHomeVisit(
            deps,
            rescueStaff,
            {
              applicationId,
              visitId,
              scheduledDate: '2030-01-02',
              rescheduleReason: 'adopter asked to move it',
            },
            // A reschedule assigns no checker, so the rescue lookup is never reached.
            { getRescue: vi.fn(), listStaffMembers: vi.fn(), close: vi.fn() }
          );
        },
      ],
      [
        'updates a reference check',
        async (deps, applicationId) => {
          await updateReferenceCheck(deps, rescueStaff, {
            applicationId,
            referenceId: 'ref-1',
            status: 'contacted',
          });
        },
      ],
      [
        'adds a timeline note',
        async (deps, applicationId) => {
          await addTimelineNote(deps, rescueStaff, {
            applicationId,
            title: 'Called the adopter',
            description: '',
            metadataJson: '{}',
          });
        },
      ],
    ];

  it.each(staffActions)(
    'does not nudge an idle application when staff %s today',
    async (_label, act) => {
      const { pool } = db;
      const applicationId = await submitApplication(deps);
      await ageApplication(pool, applicationId, { createdDaysAgo: 5, lastActivityDaysAgo: 5 });

      await act(deps, applicationId);
      const res = await sendApplicationStaffNudges(deps, NUDGE_OPTIONS);

      expect(res.nudgedCount).toBe(0);
      expect(await wasNudged(pool, applicationId)).toBe(false);
    }
  );

  it('nudges an idle application only once', async () => {
    const { pool } = db;
    const applicationId = await submitApplication(deps);
    await ageApplication(pool, applicationId, { createdDaysAgo: 5, lastActivityDaysAgo: 5 });

    await sendApplicationStaffNudges(deps, NUDGE_OPTIONS);
    const second = await sendApplicationStaffNudges(deps, NUDGE_OPTIONS);

    expect(second.nudgedCount).toBe(0);
  });
});
