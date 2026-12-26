// Real-Postgres coverage for home-visit type, mode and video link (#1928).
//
// The mocked handler tests script the SQL results, so they cannot show that
// a meet-and-greet really leaves the application row alone or that the
// scheduled_at expressions compile. These run the real handlers.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see
// docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  APPLICATIONS_CREATE,
  APPLICATIONS_PROCESS,
  APPLICATIONS_UPDATE,
  APPLICATIONS_VIEW,
  type RescueId,
  type UserId,
} from '@adopt-dont-shop/lib.types';
import {
  createTestDatabase,
  makeNatsDouble,
  testPrincipal,
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import { makeStartDraft, makeSubmitDraft } from './handlers.js';
import {
  listHomeVisits,
  updateHomeVisit as updateHomeVisitHandler,
} from './home-visit-handlers.js';
import type { PetsClient } from './pets-client.js';
import type { RescueClient } from './rescue-client.js';
import { scheduleHomeVisit as scheduleHomeVisitHandler, startReview } from './review-handlers.js';

const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'),
  registerTsxLoader: true,
} as const;

const RESCUE_ID = randomUUID();
const SCHEDULED_AT = '2026-07-01T13:00:00.000Z';

// randomUUID() returns a plain string; UserId / RescueId are branded strings
// with no runtime representation, so casts are the only way to build them.
const adopter = testPrincipal({
  userId: randomUUID() as UserId,
  roles: ['adopter'],
  permissions: [APPLICATIONS_CREATE, APPLICATIONS_UPDATE],
});
const rescueStaff = testPrincipal({
  userId: randomUUID() as UserId,
  roles: ['rescue_staff'],
  rescueId: RESCUE_ID as RescueId,
  permissions: [APPLICATIONS_PROCESS, APPLICATIONS_UPDATE, APPLICATIONS_VIEW],
});

// Only getPet is used by StartDraft; the cast is for the unused gRPC surface.
const petsClient = { getPet: vi.fn().mockResolvedValue({ pet: { rescueId: RESCUE_ID } }) };
// Assigning a checker is not exercised here (see home-visit-checker.integration.test.ts), so the
// rescue lookup is a stub that must not be reached.
// A bare stub: only the unused listStaffMembers is needed, so the rest of the gRPC client surface is
// cast away.
const rescueClient = { listStaffMembers: vi.fn() } as unknown as RescueClient;
const updateHomeVisit = (
  deps: HandlerDeps,
  principal: typeof rescueStaff,
  req: Parameters<typeof updateHomeVisitHandler>[2]
) => updateHomeVisitHandler(deps, principal, req, rescueClient);
const scheduleHomeVisit = (
  deps: HandlerDeps,
  principal: Parameters<typeof scheduleHomeVisitHandler>[1],
  req: Parameters<typeof scheduleHomeVisitHandler>[2]
) => scheduleHomeVisitHandler(deps, principal, req, rescueClient);
const startDraft = makeStartDraft(petsClient as unknown as PetsClient);
const submitDraft = makeSubmitDraft(petsClient as unknown as PetsClient);

const underReviewApplication = async (deps: HandlerDeps): Promise<string> => {
  const draft = await startDraft(deps, adopter, { adopterId: adopter.userId, petId: randomUUID() });
  const applicationId = draft.application?.applicationId ?? '';
  await submitDraft(deps, adopter, {
    applicationId,
    expectedVersion: draft.application?.version ?? 0,
  });
  await startReview(deps, rescueStaff, { applicationId });
  return applicationId;
};

const applicationStatus = async (deps: HandlerDeps, applicationId: string): Promise<string> => {
  const { rows } = await deps.pool.query<{ status: string }>(
    `SELECT status FROM applications WHERE application_id = $1`,
    [applicationId]
  );
  return rows[0]?.status ?? '';
};

// The stored instant beside the wall-clock date and time columns of the application's visits.
const storedSchedules = async (deps: HandlerDeps, applicationId: string): Promise<string[]> => {
  const { rows } = await deps.pool.query<{ schedule: string }>(
    `SELECT scheduled_date::text || ' ' || scheduled_time::text || ' = ' ||
            to_char(scheduled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"') AS schedule
       FROM home_visits WHERE application_id = $1`,
    [applicationId]
  );
  return rows.map(r => r.schedule);
};

describe.skipIf(!process.env.DATABASE_URL)('home-visit type, mode and link (real Postgres)', () => {
  // One migrated schema for the file (creating it is most of the cost); every
  // test files its own application, so they do not interfere.
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase(DB_OPTIONS);
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });

  it('a meet_and_greet never changes the application status, and does not disturb a home_check', async () => {
    const deps: HandlerDeps = { pool: db.pool, nats: makeNatsDouble().connection };
    const applicationId = await underReviewApplication(deps);

    await scheduleHomeVisit(deps, rescueStaff, {
      applicationId,
      scheduledAt: SCHEDULED_AT,
      visitType: 'meet_and_greet',
    });
    expect(await applicationStatus(deps, applicationId)).toBe('under_review');

    await scheduleHomeVisit(deps, rescueStaff, { applicationId, scheduledAt: SCHEDULED_AT });
    expect(await applicationStatus(deps, applicationId)).toBe('home_visit_scheduled');

    const { visits } = await listHomeVisits(deps, rescueStaff, { applicationId });
    expect(visits.map(v => v.visitType).sort()).toEqual(['home_check', 'meet_and_greet']);
    expect(visits.every(v => v.mode === 'in_person')).toBe(true);
  });

  it('completing a meet_and_greet through UpdateHomeVisit leaves the application status alone', async () => {
    const deps: HandlerDeps = { pool: db.pool, nats: makeNatsDouble().connection };
    const applicationId = await underReviewApplication(deps);
    await scheduleHomeVisit(deps, rescueStaff, {
      applicationId,
      scheduledAt: SCHEDULED_AT,
      visitType: 'meet_and_greet',
    });
    const { visits } = await listHomeVisits(deps, rescueStaff, { applicationId });
    const visitId = visits[0]?.visitId ?? '';

    await updateHomeVisit(deps, rescueStaff, { applicationId, visitId, status: 'in_progress' });
    const done = await updateHomeVisit(deps, rescueStaff, {
      applicationId,
      visitId,
      status: 'completed',
      outcome: 'approved',
    });

    expect(done.visit?.status).toBe('completed');
    expect(await applicationStatus(deps, applicationId)).toBe('under_review');
  });

  it('stores a video link, records the scheduled instant, and clears the link when the visit goes in person', async () => {
    const deps: HandlerDeps = { pool: db.pool, nats: makeNatsDouble().connection };
    const applicationId = await underReviewApplication(deps);

    await scheduleHomeVisit(deps, rescueStaff, {
      applicationId,
      scheduledAt: SCHEDULED_AT,
      mode: 'video',
      videoLink: 'https://meet.example.org/room/abc',
    });
    const { visits } = await listHomeVisits(deps, rescueStaff, { applicationId });
    expect(visits[0]).toMatchObject({
      visitType: 'home_check',
      mode: 'video',
      videoLink: 'https://meet.example.org/room/abc',
      scheduledAt: SCHEDULED_AT,
    });

    const visitId = visits[0]?.visitId ?? '';
    const moved = await updateHomeVisit(deps, rescueStaff, {
      applicationId,
      visitId,
      mode: 'in_person',
    });
    expect(moved.visit?.mode).toBe('in_person');
    expect(moved.visit).not.toHaveProperty('videoLink');
  });

  it('rescheduling through UpdateHomeVisit moves scheduled_at (Europe/London wall-clock)', async () => {
    const deps: HandlerDeps = { pool: db.pool, nats: makeNatsDouble().connection };
    const applicationId = await underReviewApplication(deps);
    await scheduleHomeVisit(deps, rescueStaff, { applicationId, scheduledAt: SCHEDULED_AT });
    const { visits } = await listHomeVisits(deps, rescueStaff, { applicationId });

    const moved = await updateHomeVisit(deps, rescueStaff, {
      applicationId,
      visitId: visits[0]?.visitId ?? '',
      scheduledDate: '2026-07-02',
      scheduledTime: '10:00:00',
    });

    // 10:00 BST is 09:00Z.
    expect(moved.visit?.scheduledAt).toBe('2026-07-02T09:00:00.000Z');
  });

  // The rescue app sends the instant the staff member picked: 10:00 on a July
  // day in the UK arrives as 09:00Z.
  it('scheduling in British Summer Time stores the UK wall-clock date and time beside the exact instant', async () => {
    const deps: HandlerDeps = { pool: db.pool, nats: makeNatsDouble().connection };
    const applicationId = await underReviewApplication(deps);

    await scheduleHomeVisit(deps, rescueStaff, {
      applicationId,
      scheduledAt: '2027-07-01T09:00:00.000Z',
    });

    expect(await storedSchedules(deps, applicationId)).toEqual([
      '2027-07-01 10:00:00 = 2027-07-01T09:00Z',
    ]);
  });

  it('rescheduling through ScheduleHomeVisit stores the UK date when the instant falls after UK midnight', async () => {
    const deps: HandlerDeps = { pool: db.pool, nats: makeNatsDouble().connection };
    const applicationId = await underReviewApplication(deps);
    await scheduleHomeVisit(deps, rescueStaff, { applicationId, scheduledAt: SCHEDULED_AT });

    // 23:30Z on 1 July is 00:30 on 2 July in the UK.
    await scheduleHomeVisit(deps, rescueStaff, {
      applicationId,
      scheduledAt: '2027-07-01T23:30:00.000Z',
    });

    expect(await storedSchedules(deps, applicationId)).toEqual([
      '2027-07-02 00:30:00 = 2027-07-01T23:30Z',
    ]);
  });

  it('changing only the date of a summer visit keeps its UK time of day', async () => {
    const deps: HandlerDeps = { pool: db.pool, nats: makeNatsDouble().connection };
    const applicationId = await underReviewApplication(deps);
    await scheduleHomeVisit(deps, rescueStaff, {
      applicationId,
      scheduledAt: '2027-07-01T09:00:00.000Z',
    });
    const { visits } = await listHomeVisits(deps, rescueStaff, { applicationId });

    const moved = await updateHomeVisit(deps, rescueStaff, {
      applicationId,
      visitId: visits[0]?.visitId ?? '',
      scheduledDate: '2027-07-05',
    });

    expect(moved.visit?.scheduledAt).toBe('2027-07-05T09:00:00.000Z');
  });

  it('rejects an invalid link without writing a visit', async () => {
    const deps: HandlerDeps = { pool: db.pool, nats: makeNatsDouble().connection };
    const applicationId = await underReviewApplication(deps);

    await expect(
      scheduleHomeVisit(deps, rescueStaff, {
        applicationId,
        scheduledAt: SCHEDULED_AT,
        mode: 'video',
        videoLink: 'http://meet.example.org/room/abc',
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });

    const { visits } = await listHomeVisits(deps, rescueStaff, { applicationId });
    expect(visits).toHaveLength(0);
    expect(await applicationStatus(deps, applicationId)).toBe('under_review');
  });
});
