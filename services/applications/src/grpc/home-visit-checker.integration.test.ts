// Real-Postgres coverage for visit checkers (#1929).
//
// The mocked handler tests script the SQL results, so they cannot show that the checker query
// really filters to the caller's own visits, that the write and its audit events commit together
// (and roll back together), or that FOR UPDATE and the transition trigger work on a live schema.
// These run the real handlers against a migrated schema.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  APPLICATIONS_CREATE,
  APPLICATIONS_PROCESS,
  APPLICATIONS_UPDATE,
  APPLICATIONS_VIEW,
  HOME_VISITS_CONDUCT,
  type RescueId,
  type UserId,
} from '@adopt-dont-shop/lib.types';
import {
  createTestDatabase,
  makeNatsDouble,
  testPrincipal,
  type NatsDouble,
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import { makeStartDraft, makeSubmitDraft } from './handlers.js';
import {
  listHomeVisits,
  listMyHomeVisits,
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
const OTHER_RESCUE_ID = randomUUID();
const SCHEDULED_AT = '2026-07-01T13:00:00.000Z';

// randomUUID() returns a plain string; UserId / RescueId are branded strings with no runtime
// representation, so casts are the only way to build them.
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
const volunteer = (rescueId: string = RESCUE_ID) =>
  testPrincipal({
    userId: randomUUID() as UserId,
    roles: ['rescue_volunteer'],
    rescueId: rescueId as RescueId,
    permissions: [HOME_VISITS_CONDUCT],
  });

const petsClient = { getPet: vi.fn().mockResolvedValue({ pet: { rescueId: RESCUE_ID } }) };
const startDraft = makeStartDraft(petsClient as unknown as PetsClient);
const submitDraft = makeSubmitDraft(petsClient as unknown as PetsClient);

// Staff of the rescue, as service.rescue would list them.
const staffUserIds = new Set<string>();
const rescueClient = {
  listStaffMembers: vi.fn(async () => ({
    staffMembers: [...staffUserIds].map(userId => ({ userId })),
  })),
} as unknown as RescueClient;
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

type Seeded = { applicationId: string; visitId: string };

const seedVisit = async (deps: HandlerDeps, mode: 'in_person' | 'video' = 'in_person') => {
  const draft = await startDraft(deps, adopter, { adopterId: adopter.userId, petId: randomUUID() });
  const applicationId = draft.application?.applicationId ?? '';
  await submitDraft(deps, adopter, {
    applicationId,
    expectedVersion: draft.application?.version ?? 0,
  });
  await startReview(deps, rescueStaff, { applicationId });
  await scheduleHomeVisit(deps, rescueStaff, {
    applicationId,
    scheduledAt: SCHEDULED_AT,
    ...(mode === 'video' ? { mode, videoLink: 'https://meet.example.org/room/abc' } : {}),
  });
  // The projector rewrites the read-model row on every command, so the applicant snapshot is set
  // last.
  await deps.pool.query(
    `UPDATE applications
        SET applicant_name = 'Sam Adopter', pet_type = 'dog', pet_breed = 'Labrador',
            documents = jsonb_build_object('answers', jsonb_build_object('personalInfo',
              jsonb_build_object('phone', '07700 900123', 'address', '1 High Street',
                                 'city', 'Leeds', 'postcode', 'LS1 1AA',
                                 'email', 'sam@example.org', 'dateOfBirth', '1990-01-01')))
      WHERE application_id = $1`,
    [applicationId]
  );
  const { visits } = await listHomeVisits(deps, rescueStaff, { applicationId });
  return { applicationId, visitId: visits[0]?.visitId ?? '' } satisfies Seeded;
};

type AuditPayload = { aggregateId: string; action: string; payload: unknown };

// What reached the bus: committed audit events for one visit, in order. A rolled-back write
// stages nothing, so it never shows up here.
const auditEvents = (nats: NatsDouble, visitId: string): AuditPayload[] =>
  nats.published
    .filter(call => call.subject === 'applications.actionTaken' && call.data !== undefined)
    .map(
      call => (JSON.parse(new TextDecoder().decode(call.data)) as { payload: AuditPayload }).payload
    )
    .filter(event => event.aggregateId === visitId);

describe.skipIf(!process.env.DATABASE_URL)('home visit checkers (real Postgres)', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase(DB_OPTIONS);
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });

  it('assigns a checker, who then sees only their own visit, trimmed to what a visit needs', async () => {
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };
    const checker = volunteer();
    staffUserIds.add(checker.userId);
    const mine = await seedVisit(deps);
    await seedVisit(deps); // someone else's, unassigned

    await updateHomeVisit(deps, rescueStaff, { ...mine, assignedStaff: checker.userId });
    const res = await listMyHomeVisits(deps, checker, {});

    expect(res.visits).toHaveLength(1);
    expect(res.visits[0]).toMatchObject({
      visitId: mine.visitId,
      applicantName: 'Sam Adopter',
      applicantPhone: '07700 900123',
      address: '1 High Street, Leeds, LS1 1AA',
      petType: 'dog',
      petBreed: 'Labrador',
    });
    expect(JSON.stringify(res)).not.toMatch(/sam@example\.org|1990-01-01/);
    expect(auditEvents(nats, mine.visitId)).toEqual([
      expect.objectContaining({ action: 'assign' }),
    ]);
  });

  it('assigns the checker staff picked while scheduling, audited, for either visit type', async () => {
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };
    const checker = volunteer();
    staffUserIds.add(checker.userId);
    const { applicationId } = await seedVisit(deps);

    for (const visitType of ['home_check', 'meet_and_greet']) {
      await scheduleHomeVisit(deps, rescueStaff, {
        applicationId,
        scheduledAt: SCHEDULED_AT,
        visitType,
        assignedStaff: checker.userId,
      });
    }

    const { visits } = await listMyHomeVisits(deps, checker, {});
    expect(visits.map(v => v.visitType).sort()).toEqual(['home_check', 'meet_and_greet']);
    for (const visit of visits) {
      expect(auditEvents(nats, visit.visitId)).toEqual([
        expect.objectContaining({ action: 'assign' }),
      ]);
    }
  });

  it('keeps the checker, unaudited, when a visit is scheduled again without one', async () => {
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };
    const checker = volunteer();
    staffUserIds.add(checker.userId);
    const seeded = await seedVisit(deps);
    const again = {
      applicationId: seeded.applicationId,
      scheduledAt: SCHEDULED_AT,
      visitType: 'meet_and_greet',
    };
    await scheduleHomeVisit(deps, rescueStaff, { ...again, assignedStaff: checker.userId });

    await scheduleHomeVisit(deps, rescueStaff, again);
    await scheduleHomeVisit(deps, rescueStaff, { ...again, assignedStaff: '' });
    await scheduleHomeVisit(deps, rescueStaff, { ...again, assignedStaff: checker.userId });

    const { visits } = await listMyHomeVisits(deps, checker, {});
    expect(visits).toHaveLength(1);
    expect(auditEvents(nats, visits[0].visitId)).toHaveLength(1);
  });

  it('schedules nothing when the picked checker is not staff of the rescue', async () => {
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };
    const { applicationId } = await seedVisit(deps);

    await expect(
      scheduleHomeVisit(deps, rescueStaff, {
        applicationId,
        scheduledAt: SCHEDULED_AT,
        visitType: 'meet_and_greet',
        assignedStaff: volunteer(OTHER_RESCUE_ID).userId,
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });

    const { visits } = await listHomeVisits(deps, rescueStaff, { applicationId });
    expect(visits.map(v => v.visitType)).toEqual(['home_check']);
  });

  it('hides the address on a video visit and skips another rescue and unassigned visits', async () => {
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };
    const checker = volunteer();
    staffUserIds.add(checker.userId);
    const video = await seedVisit(deps, 'video');
    await updateHomeVisit(deps, rescueStaff, { ...video, assignedStaff: checker.userId });

    const res = await listMyHomeVisits(deps, checker, {});
    expect(res.visits).toHaveLength(1);
    expect(res.visits[0].videoLink).toBe('https://meet.example.org/room/abc');
    expect(res.visits[0]).not.toHaveProperty('address');

    // Same user id, but acting for a different rescue: sees nothing.
    const elsewhere = testPrincipal({
      userId: checker.userId,
      roles: ['rescue_volunteer'],
      rescueId: OTHER_RESCUE_ID as RescueId,
      permissions: [HOME_VISITS_CONDUCT],
    });
    expect((await listMyHomeVisits(deps, elsewhere, {})).visits).toEqual([]);
  });

  it('refuses a checker who is not staff of the rescue, writing and auditing nothing', async () => {
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };
    const outsider = volunteer(OTHER_RESCUE_ID);
    const seeded = await seedVisit(deps);

    await expect(
      updateHomeVisit(deps, rescueStaff, { ...seeded, assignedStaff: outsider.userId })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });

    const { visits } = await listHomeVisits(deps, rescueStaff, {
      applicationId: seeded.applicationId,
    });
    expect(visits[0]).not.toHaveProperty('assignedStaff');
    expect(auditEvents(nats, seeded.visitId)).toEqual([]);
  });

  it('lets the assigned checker complete the visit, audited, and nobody else touch it', async () => {
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };
    const checker = volunteer();
    const otherChecker = volunteer();
    staffUserIds.add(checker.userId);
    const seeded = await seedVisit(deps);
    await updateHomeVisit(deps, rescueStaff, { ...seeded, assignedStaff: checker.userId });

    await expect(
      updateHomeVisit(deps, otherChecker, { ...seeded, status: 'in_progress' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

    await updateHomeVisit(deps, checker, { ...seeded, status: 'in_progress' });
    const done = await updateHomeVisit(deps, checker, {
      ...seeded,
      status: 'completed',
      outcome: 'approved',
      outcomeNotes: 'secure garden',
    });

    expect(done.visit).toMatchObject({ status: 'completed', outcome: 'approved' });
    const events = auditEvents(nats, seeded.visitId);
    expect(events.map(e => e.action)).toEqual(['assign', 'record_outcome']);
    expect(JSON.stringify(events)).not.toContain('secure garden');
  });

  it('rolls the write back and publishes nothing when the transition is refused', async () => {
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };
    const checker = volunteer();
    staffUserIds.add(checker.userId);
    const seeded = await seedVisit(deps);
    await updateHomeVisit(deps, rescueStaff, { ...seeded, assignedStaff: checker.userId });
    await updateHomeVisit(deps, checker, { ...seeded, status: 'in_progress' });
    await updateHomeVisit(deps, checker, { ...seeded, status: 'completed', outcome: 'approved' });

    // completed is terminal: a checker's second outcome must not land, nor be audited.
    await expect(
      updateHomeVisit(deps, checker, { ...seeded, status: 'in_progress', outcome: 'rejected' })
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });

    const { visits } = await listHomeVisits(deps, rescueStaff, {
      applicationId: seeded.applicationId,
    });
    expect(visits[0].outcome).toBe('approved');
    expect(auditEvents(nats, seeded.visitId).map(e => e.action)).toEqual([
      'assign',
      'record_outcome',
    ]);
  });
});
