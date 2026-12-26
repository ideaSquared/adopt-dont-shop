// Real-Postgres coverage for visit entries on the application timeline (#1934): what a booking,
// reschedule, cancellation and outcome each add, who and when, that none of them reads as a status
// change, and that no free text (cancel or reschedule reasons, checker notes) reaches the entry.
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  APPLICATIONS_CREATE,
  APPLICATIONS_PROCESS,
  APPLICATIONS_UPDATE,
  APPLICATIONS_VIEW,
  type RescueId,
  type UserId,
} from '@adopt-dont-shop/lib.types';
import { ApplicationsV1 } from '@adopt-dont-shop/proto';
import {
  createTestDatabase,
  makeNatsDouble,
  testPrincipal,
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import { makeStartDraft, makeSubmitDraft } from './handlers.js';
import { getApplication } from './read-handlers.js';
import { updateHomeVisit } from './home-visit-handlers.js';
import type { PetsClient } from './pets-client.js';
import type { RescueClient } from './rescue-client.js';
import { scheduleHomeVisit as scheduleHomeVisitHandler, startReview } from './review-handlers.js';
import {
  bookVisitSlot,
  cancelVisitBooking,
  rescheduleVisitBooking,
} from './visit-booking-handlers.js';
import { loadVisitTimeline } from './visit-timeline.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

const K = ApplicationsV1.TimelineEntryKind;
const STAFF_VIEW = { includeOutcomes: true };
const S = ApplicationsV1.ApplicationStatus;
const RESCUE_ID = randomUUID();

// randomUUID() returns a plain string; UserId and RescueId are branded strings with no runtime
// form, so a cast is the only way to build one.
const staffId = randomUUID();
const staff = testPrincipal({
  userId: staffId as UserId,
  roles: ['rescue_staff'],
  rescueId: RESCUE_ID as RescueId,
  permissions: [APPLICATIONS_PROCESS, APPLICATIONS_UPDATE, APPLICATIONS_VIEW],
});
const adopterId = randomUUID();
const adopter = testPrincipal({
  userId: adopterId as UserId,
  roles: ['adopter'],
  permissions: [APPLICATIONS_CREATE, APPLICATIONS_VIEW, APPLICATIONS_UPDATE],
});
// A bare stub: only listStaffMembers is ever called, so the rest of the gRPC client surface is
// cast away.
const rescueClient = {
  listStaffMembers: async () => ({ staffMembers: [{ userId: staffId }] }),
} as unknown as RescueClient;
const scheduleHomeVisit = (
  deps: HandlerDeps,
  principal: Parameters<typeof scheduleHomeVisitHandler>[1],
  req: Parameters<typeof scheduleHomeVisitHandler>[2]
) => scheduleHomeVisitHandler(deps, principal, req, rescueClient);

describe.skipIf(!process.env.DATABASE_URL)('visit entries on the timeline (real Postgres)', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase(DB_OPTIONS);
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });
  beforeEach(async () => {
    await db.pool.query(
      'TRUNCATE applications, home_visits, visit_slots, home_visit_status_transitions, home_visit_reschedules, home_visit_outcomes, event_outbox CASCADE'
    );
  });

  // A visit is started before it can be completed.
  const startVisit = (applicationId: string, visitId: string) =>
    updateHomeVisit(deps(), staff, { applicationId, visitId, status: 'in_progress' }, rescueClient);

  const deps = (): HandlerDeps => ({ pool: db.pool, nats: makeNatsDouble().connection });

  const seedApplication = async (): Promise<string> => {
    const applicationId = randomUUID();
    await db.pool.query(
      `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status)
       VALUES ($1, $2, $3, $4, 'submitted')`,
      [applicationId, adopterId, randomUUID(), RESCUE_ID]
    );
    return applicationId;
  };
  const seedSlot = async (hoursAhead: number, visitType = 'meet_and_greet'): Promise<string> => {
    const slotId = randomUUID();
    await db.pool.query(
      `INSERT INTO visit_slots
         (slot_id, rescue_id, starts_at, duration_minutes, visit_type, mode, created_by)
       VALUES ($1, $2, now() + ($3 * interval '1 hour'), 60, $4, 'in_person', $5)`,
      [slotId, RESCUE_ID, hoursAhead, visitType, randomUUID()]
    );
    return slotId;
  };
  const book = async (applicationId: string, hoursAhead = 72, visitType = 'meet_and_greet') => {
    const res = await bookVisitSlot(deps(), adopter, {
      applicationId,
      slotId: await seedSlot(hoursAhead, visitType),
    });
    return res.visit?.visitId ?? '';
  };

  it('is empty when the application has no visits', async () => {
    expect(await loadVisitTimeline(db.pool, await seedApplication(), STAFF_VIEW)).toEqual([]);
  });

  it('shows a booking with the adopter who booked it, and no status change', async () => {
    const applicationId = await seedApplication();
    const visitId = await book(applicationId);

    const [entry, ...rest] = await loadVisitTimeline(db.pool, applicationId, STAFF_VIEW);

    expect(rest).toEqual([]);
    expect(entry).toMatchObject({
      applicationId,
      kind: K.TIMELINE_ENTRY_KIND_VISIT_BOOKED,
      visitId,
      visitType: 'meet_and_greet',
      actorUserId: adopterId,
      fromStatus: S.APPLICATION_STATUS_UNSPECIFIED,
      toStatus: S.APPLICATION_STATUS_UNSPECIFIED,
    });
    expect(Date.parse(entry.visitScheduledAt ?? '')).toBeGreaterThan(Date.now());
    expect(Date.parse(entry.occurredAt)).toBeLessThanOrEqual(Date.now());
  });

  it('shows each reschedule once, in order, with the new time and no reason', async () => {
    const applicationId = await seedApplication();
    const visitId = await book(applicationId, 72);
    const first = await seedSlot(96);
    const second = await seedSlot(120);
    for (const slotId of [first, second]) {
      await rescheduleVisitBooking(deps(), adopter, {
        applicationId,
        visitId,
        slotId,
        reason: 'My private reason',
      });
    }

    const entries = await loadVisitTimeline(db.pool, applicationId, STAFF_VIEW);

    expect(entries.map(e => e.kind)).toEqual([
      K.TIMELINE_ENTRY_KIND_VISIT_BOOKED,
      K.TIMELINE_ENTRY_KIND_VISIT_RESCHEDULED,
      K.TIMELINE_ENTRY_KIND_VISIT_RESCHEDULED,
    ]);
    const { rows } = await db.pool.query<{ slot_id: string; starts_at: Date }>(
      `SELECT slot_id, starts_at FROM visit_slots WHERE slot_id = ANY($1)`,
      [[first, second]]
    );
    const startOf = (slotId: string) => rows.find(r => r.slot_id === slotId)?.starts_at.getTime();
    expect(Date.parse(entries[1].visitScheduledAt ?? '')).toBe(startOf(first));
    expect(Date.parse(entries[2].visitScheduledAt ?? '')).toBe(startOf(second));
    // The booking keeps the time it was originally booked for, not the latest one.
    expect(Date.parse(entries[0].visitScheduledAt ?? '')).toBeLessThan(startOf(first) ?? 0);
    expect(entries.every(e => e.actorUserId === adopterId)).toBe(true);
    expect(JSON.stringify(entries)).not.toContain('My private reason');
  });

  it('shows a staff reschedule through UpdateHomeVisit, with the staff member', async () => {
    const applicationId = await seedApplication();
    const visitId = await book(applicationId);

    await updateHomeVisit(
      deps(),
      staff,
      { applicationId, visitId, scheduledDate: '2031-03-04', scheduledTime: '10:30:00' },
      rescueClient
    );

    const rescheduled = (await loadVisitTimeline(db.pool, applicationId, STAFF_VIEW)).filter(
      e => e.kind === K.TIMELINE_ENTRY_KIND_VISIT_RESCHEDULED
    );
    expect(rescheduled).toHaveLength(1);
    expect(rescheduled[0]).toMatchObject({ visitId, actorUserId: staffId });
    expect(rescheduled[0].visitScheduledAt).toBe('2031-03-04T10:30:00.000Z');
  });

  it('does not record a reschedule when UpdateHomeVisit leaves the time alone', async () => {
    const applicationId = await seedApplication();
    const visitId = await book(applicationId);

    await updateHomeVisit(
      deps(),
      staff,
      { applicationId, visitId, notes: 'Bring treats' },
      rescueClient
    );

    const kinds = (await loadVisitTimeline(db.pool, applicationId, STAFF_VIEW)).map(e => e.kind);
    expect(kinds).toEqual([K.TIMELINE_ENTRY_KIND_VISIT_BOOKED]);
  });

  it('shows an adopter cancellation with who cancelled and none of the reason', async () => {
    const applicationId = await seedApplication();
    const visitId = await book(applicationId);
    await cancelVisitBooking(deps(), adopter, {
      applicationId,
      visitId,
      reason: 'Family emergency, private',
    });

    const cancelled = (await loadVisitTimeline(db.pool, applicationId, STAFF_VIEW)).filter(
      e => e.kind === K.TIMELINE_ENTRY_KIND_VISIT_CANCELLED
    );

    expect(cancelled).toHaveLength(1);
    expect(cancelled[0]).toMatchObject({ visitId, actorUserId: adopterId });
    expect(cancelled[0].note).toBeUndefined();
    expect(JSON.stringify(cancelled)).not.toContain('Family emergency');
  });

  it('shows a staff cancellation with its actor and none of the reason', async () => {
    const other = await seedApplication();
    const otherVisit = await book(other);
    await updateHomeVisit(
      deps(),
      staff,
      {
        applicationId: other,
        visitId: otherVisit,
        status: 'cancelled',
        cancelledReason: 'Staff reason',
      },
      rescueClient
    );
    const byStaff = (await loadVisitTimeline(db.pool, other, STAFF_VIEW)).find(
      e => e.kind === K.TIMELINE_ENTRY_KIND_VISIT_CANCELLED
    );
    expect(byStaff).toMatchObject({ actorUserId: staffId });
    expect(JSON.stringify(byStaff)).not.toContain('Staff reason');
  });

  it('shows the outcome with who recorded it and when, without the checker notes', async () => {
    const applicationId = await seedApplication();
    const visitId = await book(applicationId, 72, 'home_check');
    await startVisit(applicationId, visitId);
    await updateHomeVisit(
      deps(),
      staff,
      {
        applicationId,
        visitId,
        status: 'completed',
        outcome: 'conditional',
        outcomeNotes: 'Fence needs fixing',
        notes: 'Dog barked a lot',
      },
      rescueClient
    );

    const outcome = (await loadVisitTimeline(db.pool, applicationId, STAFF_VIEW)).find(
      e => e.kind === K.TIMELINE_ENTRY_KIND_VISIT_OUTCOME
    );

    expect(outcome).toMatchObject({
      visitId,
      visitType: 'home_check',
      visitOutcome: 'conditional',
      actorUserId: staffId,
      fromStatus: S.APPLICATION_STATUS_UNSPECIFIED,
      toStatus: S.APPLICATION_STATUS_UNSPECIFIED,
    });
    expect(Date.parse(outcome?.occurredAt ?? '')).toBeLessThanOrEqual(Date.now());
    const serialised = JSON.stringify(outcome);
    expect(serialised).not.toContain('Fence needs fixing');
    expect(serialised).not.toContain('Dog barked');
  });

  it('adds no outcome entry for a completed visit that recorded none', async () => {
    const applicationId = await seedApplication();
    const visitId = await book(applicationId);
    await startVisit(applicationId, visitId);
    await updateHomeVisit(
      deps(),
      staff,
      { applicationId, visitId, status: 'completed' },
      rescueClient
    );

    const kinds = (await loadVisitTimeline(db.pool, applicationId, STAFF_VIEW)).map(e => e.kind);
    expect(kinds).toEqual([
      K.TIMELINE_ENTRY_KIND_VISIT_BOOKED,
      K.TIMELINE_ENTRY_KIND_VISIT_COMPLETED,
    ]);
  });

  it("leaves out other applications' visits", async () => {
    const mine = await seedApplication();
    await book(await seedApplication());
    expect(await loadVisitTimeline(db.pool, mine, STAFF_VIEW)).toEqual([]);
  });

  describe('outcome attribution', () => {
    const otherStaffId = randomUUID();
    const otherStaff = testPrincipal({
      userId: otherStaffId as UserId,
      roles: ['rescue_staff'],
      rescueId: RESCUE_ID as RescueId,
      permissions: [APPLICATIONS_PROCESS, APPLICATIONS_UPDATE, APPLICATIONS_VIEW],
    });
    const outcomes = async (applicationId: string) =>
      (await loadVisitTimeline(db.pool, applicationId, STAFF_VIEW)).filter(
        e => e.kind === K.TIMELINE_ENTRY_KIND_VISIT_OUTCOME
      );

    it('credits an outcome set after completion to whoever set it, at that time', async () => {
      const applicationId = await seedApplication();
      const visitId = await book(applicationId);
      await startVisit(applicationId, visitId);
      await updateHomeVisit(
        deps(),
        staff,
        { applicationId, visitId, status: 'completed' },
        rescueClient
      );
      expect(await outcomes(applicationId)).toEqual([]);
      const before = Date.now();

      await updateHomeVisit(
        deps(),
        otherStaff,
        { applicationId, visitId, outcome: 'rejected' },
        rescueClient
      );

      const [entry, ...rest] = await outcomes(applicationId);
      expect(rest).toEqual([]);
      expect(entry).toMatchObject({ visitOutcome: 'rejected', actorUserId: otherStaffId });
      expect(Date.parse(entry.occurredAt)).toBeGreaterThanOrEqual(before - 1000);
    });

    it('adds a new entry for a corrected outcome and keeps the first under its writer', async () => {
      const applicationId = await seedApplication();
      const visitId = await book(applicationId, 72, 'home_check');
      await startVisit(applicationId, visitId);
      await updateHomeVisit(
        deps(),
        staff,
        { applicationId, visitId, status: 'completed', outcome: 'conditional' },
        rescueClient
      );
      await updateHomeVisit(
        deps(),
        otherStaff,
        { applicationId, visitId, outcome: 'approved' },
        rescueClient
      );
      // Resending the current outcome changes nothing, so it adds nothing.
      await updateHomeVisit(
        deps(),
        staff,
        { applicationId, visitId, outcome: 'approved' },
        rescueClient
      );

      const entries = await outcomes(applicationId);
      expect(entries.map(e => [e.visitOutcome, e.actorUserId])).toEqual([
        ['conditional', staffId],
        ['approved', otherStaffId],
      ]);
    });
  });

  describe('staff scheduling through ScheduleHomeVisit', () => {
    const FIRST = '2031-07-01T13:00:00.000Z';
    const SECOND = '2031-07-09T13:00:00.000Z';
    const petsClient = { getPet: vi.fn().mockResolvedValue({ pet: { rescueId: RESCUE_ID } }) };
    // Only getPet is used by StartDraft and SubmitDraft; the cast drops the unused client surface.
    const pets = petsClient as unknown as PetsClient;
    const underReviewApplication = async (): Promise<string> => {
      const draft = await makeStartDraft(pets)(deps(), adopter, {
        adopterId: adopterId,
        petId: randomUUID(),
      });
      const applicationId = draft.application?.applicationId ?? '';
      await makeSubmitDraft(pets)(deps(), adopter, {
        applicationId,
        expectedVersion: draft.application?.version ?? 0,
      });
      await startReview(deps(), staff, { applicationId });
      return applicationId;
    };

    it('shows an adopter that a visit was completed, never the outcome; staff see both', async () => {
      const applicationId = await underReviewApplication();
      await scheduleHomeVisit(deps(), staff, {
        applicationId,
        scheduledAt: FIRST,
        visitType: 'meet_and_greet',
      });
      const { rows } = await db.pool.query<{ visit_id: string }>(
        `SELECT visit_id FROM home_visits WHERE application_id = $1`,
        [applicationId]
      );
      const visitId = rows[0].visit_id;
      await startVisit(applicationId, visitId);
      await updateHomeVisit(
        deps(),
        staff,
        {
          applicationId,
          visitId,
          status: 'completed',
          outcome: 'rejected',
          outcomeNotes: 'Secret checker note',
        },
        rescueClient
      );

      const kindsFor = async (principal: typeof staff | typeof adopter) =>
        (await getApplication(deps(), principal, { applicationId, includeTimeline: true })).timeline
          .filter(e => e.kind !== undefined && e.kind !== K.TIMELINE_ENTRY_KIND_UNSPECIFIED)
          .map(e => e.kind);
      const adopterView = (
        await getApplication(deps(), adopter, { applicationId, includeTimeline: true })
      ).timeline;

      expect(await kindsFor(adopter)).toEqual([
        K.TIMELINE_ENTRY_KIND_VISIT_BOOKED,
        K.TIMELINE_ENTRY_KIND_VISIT_COMPLETED,
      ]);
      expect(JSON.stringify(adopterView)).not.toMatch(/rejected|Secret checker note/);
      expect(await kindsFor(staff)).toEqual([
        K.TIMELINE_ENTRY_KIND_VISIT_BOOKED,
        K.TIMELINE_ENTRY_KIND_VISIT_COMPLETED,
        K.TIMELINE_ENTRY_KIND_VISIT_OUTCOME,
      ]);
    });

    it('re-arms the reminder and writes one reschedule row when ScheduleHomeVisit moves a visit', async () => {
      const applicationId = await underReviewApplication();
      await scheduleHomeVisit(deps(), staff, {
        applicationId,
        scheduledAt: FIRST,
        visitType: 'meet_and_greet',
      });
      await db.pool.query(
        `UPDATE home_visits SET reminder_sent_at = now() WHERE application_id = $1`,
        [applicationId]
      );

      // The same instant is not a move: the reminder stays sent and no row is written.
      await scheduleHomeVisit(deps(), staff, {
        applicationId,
        scheduledAt: FIRST,
        visitType: 'meet_and_greet',
      });
      const stillSent = await db.pool.query<{ reminder_sent_at: Date | null }>(
        `SELECT reminder_sent_at FROM home_visits WHERE application_id = $1`,
        [applicationId]
      );
      expect(stillSent.rows[0].reminder_sent_at).not.toBeNull();

      await scheduleHomeVisit(deps(), staff, {
        applicationId,
        scheduledAt: SECOND,
        visitType: 'meet_and_greet',
      });

      const visit = await db.pool.query<{ reminder_sent_at: Date | null }>(
        `SELECT reminder_sent_at FROM home_visits WHERE application_id = $1`,
        [applicationId]
      );
      expect(visit.rows[0].reminder_sent_at).toBeNull();
      const moves = await db.pool.query(
        `SELECT 1 FROM home_visit_reschedules r JOIN home_visits v USING (visit_id)
          WHERE v.application_id = $1`,
        [applicationId]
      );
      expect(moves.rowCount).toBe(1);
    });

    it('shows a second schedule of the same visit as a reschedule, and keeps the booked time', async () => {
      const applicationId = await underReviewApplication();
      await scheduleHomeVisit(deps(), staff, {
        applicationId,
        scheduledAt: FIRST,
        visitType: 'meet_and_greet',
      });
      await scheduleHomeVisit(deps(), staff, {
        applicationId,
        scheduledAt: SECOND,
        visitType: 'meet_and_greet',
      });
      // Scheduling the same time again is not a move.
      await scheduleHomeVisit(deps(), staff, {
        applicationId,
        scheduledAt: SECOND,
        visitType: 'meet_and_greet',
      });

      const visitEntries = (await loadVisitTimeline(db.pool, applicationId, STAFF_VIEW)).filter(
        e => e.kind !== undefined && e.kind !== K.TIMELINE_ENTRY_KIND_UNSPECIFIED
      );
      expect(visitEntries.map(e => [e.kind, e.visitScheduledAt, e.actorUserId])).toEqual([
        [K.TIMELINE_ENTRY_KIND_VISIT_BOOKED, FIRST, staffId],
        [K.TIMELINE_ENTRY_KIND_VISIT_RESCHEDULED, SECOND, staffId],
      ]);
    });
  });

  it('puts a reschedule before the cancellation made in the same request', async () => {
    const applicationId = await seedApplication();
    const visitId = await book(applicationId);
    await updateHomeVisit(
      deps(),
      staff,
      {
        applicationId,
        visitId,
        scheduledDate: '2031-03-04',
        scheduledTime: '10:30:00',
        status: 'cancelled',
      },
      rescueClient
    );

    const kinds = (await loadVisitTimeline(db.pool, applicationId, STAFF_VIEW)).map(e => e.kind);
    expect(kinds).toEqual([
      K.TIMELINE_ENTRY_KIND_VISIT_BOOKED,
      K.TIMELINE_ENTRY_KIND_VISIT_RESCHEDULED,
      K.TIMELINE_ENTRY_KIND_VISIT_CANCELLED,
    ]);
  });

  it('shows the system cancellation made when another adopter claims a closed application slot', async () => {
    const applicationId = await seedApplication();
    const slotId = await seedSlot(72);
    await bookVisitSlot(deps(), adopter, { applicationId, slotId });
    await db.pool.query(`UPDATE applications SET status = 'withdrawn' WHERE application_id = $1`, [
      applicationId,
    ]);
    const newcomerId = randomUUID();
    const newcomer = testPrincipal({
      userId: newcomerId as UserId,
      roles: ['adopter'],
      permissions: [APPLICATIONS_VIEW, APPLICATIONS_UPDATE],
    });
    const newcomerApplication = randomUUID();
    await db.pool.query(
      `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status)
       VALUES ($1, $2, $3, $4, 'submitted')`,
      [newcomerApplication, newcomerId, randomUUID(), RESCUE_ID]
    );

    await bookVisitSlot(deps(), newcomer, { applicationId: newcomerApplication, slotId });

    const cancelled = (await loadVisitTimeline(db.pool, applicationId, STAFF_VIEW)).find(
      e => e.kind === K.TIMELINE_ENTRY_KIND_VISIT_CANCELLED
    );
    expect(cancelled).toMatchObject({ actorUserId: '' });
  });
});
