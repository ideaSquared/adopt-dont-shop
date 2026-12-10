// Real-Postgres coverage for the visit reminder job (#1933).
//
// Visits are inserted directly (the booking handlers are covered by
// visit-booking.integration.test.ts); what matters here is which rows the SQL selects, that the
// stamp and the event commit together, and that a reschedule re-arms the reminder.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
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
import { sendVisitReminders } from './visit-reminders.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

const RESCUE_ID = randomUUID();
const OPTIONS = { batchSize: 200 } as const;

// randomUUID() is a plain string; UserId/RescueId are branded strings with no runtime form.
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

type Submitted = { applicationId: string; adopterId: string };

const submitApplication = async (deps: HandlerDeps): Promise<Submitted> => {
  const adopter = testPrincipal({
    userId: randomUUID() as UserId,
    roles: ['adopter'],
    permissions: [APPLICATIONS_CREATE, APPLICATIONS_UPDATE],
  });
  const draft = await startDraft(deps, adopter, {
    adopterId: adopter.userId,
    petId: randomUUID(),
  });
  const applicationId = draft.application?.applicationId ?? '';
  await submitDraft(deps, adopter, {
    applicationId,
    expectedVersion: draft.application?.version ?? 0,
  });
  return { applicationId, adopterId: adopter.userId };
};

type VisitInput = {
  applicationId: string;
  hoursFromNow: number;
  status?: string;
  checker?: string | null;
  mode?: string;
  videoLink?: string | null;
};

const insertVisit = async (pool: HandlerDeps['pool'], input: VisitInput): Promise<string> => {
  const visitId = randomUUID();
  await pool.query(
    `INSERT INTO home_visits (visit_id, application_id, scheduled_date, scheduled_time,
                              scheduled_at, status, assigned_staff, mode, video_link, visit_type)
     VALUES ($1, $2, CURRENT_DATE, '10:00', now() + ($3 || ' hours')::interval,
             $4::home_visit_status, $5, $6, $7, 'meet_and_greet')`,
    [
      visitId,
      input.applicationId,
      input.hoursFromNow,
      input.status ?? 'scheduled',
      input.checker ?? null,
      input.mode ?? 'in_person',
      input.videoLink ?? null,
    ]
  );
  return visitId;
};

const stamp = async (pool: HandlerDeps['pool'], visitId: string): Promise<Date | null> => {
  const { rows } = await pool.query<{ reminder_sent_at: Date | null }>(
    `SELECT reminder_sent_at FROM home_visits WHERE visit_id = $1`,
    [visitId]
  );
  return rows[0]?.reminder_sent_at ?? null;
};

type Envelope = { id?: string; payload: Record<string, unknown> };
const reminderEvents = (nats: ReturnType<typeof makeNatsDouble>): Envelope[] =>
  nats.publishSpy.mock.calls
    .filter(([subject]) => subject === 'applications.visitReminderDue')
    .map(([, data]) => JSON.parse(new TextDecoder().decode(data as Uint8Array)) as Envelope);

describe.skipIf(!process.env.DATABASE_URL)('sendVisitReminders (real Postgres)', () => {
  let db: TestDatabase;
  let deps: HandlerDeps;
  let nats: ReturnType<typeof makeNatsDouble>;
  beforeAll(async () => {
    db = await createTestDatabase(DB_OPTIONS);
  }, 60_000);
  afterAll(async () => {
    await db.drop();
  });
  beforeEach(async () => {
    nats = makeNatsDouble();
    deps = { pool: db.pool, nats: nats.connection };
    await db.pool.query('TRUNCATE applications, application_events, event_outbox CASCADE');
  });

  it('reminds once for a visit inside the next 24 hours, carrying what the email needs', async () => {
    const { applicationId, adopterId } = await submitApplication(deps);
    const checker = randomUUID();
    const visitId = await insertVisit(db.pool, {
      applicationId,
      hoursFromNow: 23,
      checker,
      mode: 'video',
      videoLink: 'https://meet.example.com/abc',
    });

    const first = await sendVisitReminders(deps, OPTIONS);
    const second = await sendVisitReminders(deps, OPTIONS);

    expect(first.remindedCount).toBe(1);
    expect(second.remindedCount).toBe(0);
    expect(await stamp(db.pool, visitId)).not.toBeNull();
    const events = reminderEvents(nats);
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({
      visitId,
      applicationId,
      adopterId,
      rescueId: RESCUE_ID,
      checkerUserId: checker,
      visitType: 'meet_and_greet',
      mode: 'video',
      videoLink: 'https://meet.example.com/abc',
    });
  });

  it('leaves a visit more than 24 hours away until it comes inside the window', async () => {
    const { applicationId } = await submitApplication(deps);
    const visitId = await insertVisit(db.pool, { applicationId, hoursFromNow: 30 });

    const res = await sendVisitReminders(deps, OPTIONS);

    expect(res.remindedCount).toBe(0);
    expect(await stamp(db.pool, visitId)).toBeNull();
  });

  it('ignores a visit that has already started or is in the past', async () => {
    const { applicationId } = await submitApplication(deps);
    await insertVisit(db.pool, { applicationId, hoursFromNow: -2 });

    expect((await sendVisitReminders(deps, OPTIONS)).remindedCount).toBe(0);
  });

  it.each(['cancelled', 'completed'])('sends nothing for a %s visit', async status => {
    const { applicationId } = await submitApplication(deps);
    const visitId = await insertVisit(db.pool, { applicationId, hoursFromNow: 5, status });

    expect((await sendVisitReminders(deps, OPTIONS)).remindedCount).toBe(0);
    expect(await stamp(db.pool, visitId)).toBeNull();
  });

  it.each(['withdrawn', 'rejected'])(
    'sends nothing for a visit of a %s application',
    async applicationStatus => {
      const { applicationId } = await submitApplication(deps);
      await insertVisit(db.pool, { applicationId, hoursFromNow: 5 });
      await db.pool.query(
        `UPDATE applications SET status = $2::application_status WHERE application_id = $1`,
        [applicationId, applicationStatus]
      );

      expect((await sendVisitReminders(deps, OPTIONS)).remindedCount).toBe(0);
    }
  );

  it('is exactly-once when two replicas run the job at the same time', async () => {
    const { applicationId } = await submitApplication(deps);
    await insertVisit(db.pool, { applicationId, hoursFromNow: 5 });

    const results = await Promise.all([
      sendVisitReminders(deps, OPTIONS),
      sendVisitReminders(deps, OPTIONS),
    ]);

    expect(results.reduce((sum, r) => sum + r.remindedCount, 0)).toBe(1);
    expect(reminderEvents(nats)).toHaveLength(1);
  });

  it('re-arms the reminder when staff move the visit, and sends a fresh one', async () => {
    const { applicationId } = await submitApplication(deps);
    const visitId = await insertVisit(db.pool, { applicationId, hoursFromNow: 5 });
    await sendVisitReminders(deps, OPTIONS);
    expect(await stamp(db.pool, visitId)).not.toBeNull();

    await updateHomeVisit(
      deps,
      rescueStaff,
      { applicationId, visitId, scheduledTime: '23:30', rescheduleReason: 'checker unavailable' },
      { getRescue: vi.fn(), listStaffMembers: vi.fn(), close: vi.fn() }
    );
    expect(await stamp(db.pool, visitId)).toBeNull();

    // The new time is whatever the clock makes of it; pin it inside the window to see the resend.
    await db.pool.query(
      `UPDATE home_visits SET scheduled_at = now() + interval '3 hours' WHERE visit_id = $1`,
      [visitId]
    );
    const res = await sendVisitReminders(deps, OPTIONS);

    expect(res.remindedCount).toBe(1);
    const ids = reminderEvents(nats).map(e => e.id);
    expect(new Set(ids).size).toBe(2);
  });

  it('does not re-arm when an update leaves the time alone', async () => {
    const { applicationId } = await submitApplication(deps);
    const visitId = await insertVisit(db.pool, { applicationId, hoursFromNow: 5 });
    await sendVisitReminders(deps, OPTIONS);

    await updateHomeVisit(
      deps,
      rescueStaff,
      { applicationId, visitId, notes: 'bring a lead' },
      { getRescue: vi.fn(), listStaffMembers: vi.fn(), close: vi.fn() }
    );

    expect(await stamp(db.pool, visitId)).not.toBeNull();
  });
});
