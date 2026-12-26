// Real-Postgres coverage for visit slots and adopter self-booking (#1930): the booking
// transaction claims a slot exactly once under concurrent requests, the reschedule and cancel
// limits, and ownership. Skipped (not silently passed) when DATABASE_URL isn't set — see
// docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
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
import { updateHomeVisit } from './home-visit-handlers.js';
import type { RescueClient } from './rescue-client.js';
import {
  bookVisitSlot,
  cancelVisitBooking,
  createVisitSlot,
  deleteVisitSlot,
  listAvailableVisitSlots,
  listVisitSlots,
  rescheduleVisitBooking,
} from './visit-booking-handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

const HOUR_MS = 60 * 60 * 1000;
const RESCUE_ID = randomUUID();
const OTHER_RESCUE_ID = randomUUID();

const staffOf = (rescueId: string) =>
  testPrincipal({
    userId: randomUUID() as UserId,
    roles: ['rescue_staff'],
    rescueId: rescueId as RescueId,
    permissions: [APPLICATIONS_PROCESS, APPLICATIONS_UPDATE, APPLICATIONS_VIEW],
  });
const adopter = (userId: string = randomUUID()) =>
  testPrincipal({
    userId: userId as UserId,
    roles: ['adopter'],
    permissions: [APPLICATIONS_VIEW, APPLICATIONS_UPDATE],
  });

const checkerId = randomUUID();
const rescueClient = {
  listStaffMembers: async () => ({ staffMembers: [{ userId: checkerId }] }),
} as unknown as RescueClient;

describe.skipIf(!process.env.DATABASE_URL)('visit slots and booking (real Postgres)', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase(DB_OPTIONS);
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });
  beforeEach(async () => {
    await db.pool.query(
      'TRUNCATE applications, home_visits, visit_slots, home_visit_status_transitions, event_outbox CASCADE'
    );
  });

  const depsFor = () => {
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };
    return { deps, nats };
  };
  const subjects = (nats: ReturnType<typeof makeNatsDouble>): string[] =>
    nats.publishSpy.mock.calls.map(([subject]) => subject as string);

  const seedApplication = async (
    userId: string,
    opts: { status?: string; rescueId?: string } = {}
  ): Promise<string> => {
    const applicationId = randomUUID();
    await db.pool.query(
      `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status)
       VALUES ($1, $2, $3, $4, $5::application_status)`,
      [applicationId, userId, randomUUID(), opts.rescueId ?? RESCUE_ID, opts.status ?? 'submitted']
    );
    return applicationId;
  };

  // Slots are inserted directly so a test can place one inside the 24-hour window or in the past,
  // which CreateVisitSlot (rightly) refuses.
  const seedSlot = async (
    opts: {
      hoursAhead?: number;
      visitType?: string;
      mode?: string;
      rescueId?: string;
      checker?: string;
    } = {}
  ): Promise<string> => {
    const slotId = randomUUID();
    await db.pool.query(
      `INSERT INTO visit_slots
         (slot_id, rescue_id, starts_at, duration_minutes, visit_type, mode, checker_user_id, created_by)
       VALUES ($1, $2, now() + ($3 * interval '1 hour'), 60, $4, $5, $6, $7)`,
      [
        slotId,
        opts.rescueId ?? RESCUE_ID,
        opts.hoursAhead ?? 72,
        opts.visitType ?? 'meet_and_greet',
        opts.mode ?? 'in_person',
        opts.checker ?? null,
        randomUUID(),
      ]
    );
    return slotId;
  };

  const openVisitsOnSlot = async (slotId: string): Promise<number> => {
    const { rows } = await db.pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM home_visits WHERE slot_id = $1 AND status <> 'cancelled'`,
      [slotId]
    );
    return Number(rows[0].n);
  };

  describe('slots', () => {
    it('lets rescue staff publish, list and delete a slot, auditing each change', async () => {
      const { deps, nats } = depsFor();
      const staff = staffOf(RESCUE_ID);
      const startsAt = new Date(Date.now() + 48 * HOUR_MS).toISOString();

      const created = await createVisitSlot(
        deps,
        staff,
        {
          rescueId: RESCUE_ID,
          startsAt,
          durationMinutes: 45,
          visitType: 'meet_and_greet',
          mode: 'video',
          videoLink: 'https://meet.example.org/abc',
          checkerUserId: checkerId,
        },
        rescueClient
      );

      expect(created.slot).toMatchObject({
        rescueId: RESCUE_ID,
        durationMinutes: 45,
        visitType: 'meet_and_greet',
        mode: 'video',
        videoLink: 'https://meet.example.org/abc',
        checkerUserId: checkerId,
        booked: false,
      });
      expect(new Date(created.slot?.startsAt ?? '').getTime()).toBe(new Date(startsAt).getTime());

      const listed = await listVisitSlots(deps, staff, { rescueId: RESCUE_ID });
      expect(listed.slots.map(s => s.slotId)).toEqual([created.slot?.slotId]);

      await deleteVisitSlot(deps, staff, {
        rescueId: RESCUE_ID,
        slotId: created.slot?.slotId ?? '',
      });
      expect((await listVisitSlots(deps, staff, { rescueId: RESCUE_ID })).slots).toEqual([]);
      expect(subjects(nats).filter(s => s === 'applications.actionTaken')).toHaveLength(2);
    });

    it.each([
      ['a slot in the past', { startsAt: new Date(Date.now() - HOUR_MS).toISOString() }],
      ['a duration under 15 minutes', { durationMinutes: 10 }],
      ['a duration over 240 minutes', { durationMinutes: 300 }],
      ['an unknown visit type', { visitType: 'tea_party' }],
      ['a video link on an in-person slot', { videoLink: 'https://meet.example.org/abc' }],
      ['a non-https video link', { mode: 'video', videoLink: 'http://meet.example.org/abc' }],
      ['a checker who is not staff of the rescue', { checkerUserId: randomUUID() }],
    ])('refuses %s', async (_label, override) => {
      const { deps } = depsFor();
      await expect(
        createVisitSlot(
          deps,
          staffOf(RESCUE_ID),
          {
            rescueId: RESCUE_ID,
            startsAt: new Date(Date.now() + 48 * HOUR_MS).toISOString(),
            durationMinutes: 60,
            visitType: 'home_check',
            mode: 'in_person',
            ...override,
          },
          rescueClient
        )
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      expect((await db.pool.query('SELECT 1 FROM visit_slots')).rowCount).toBe(0);
    });

    it("refuses another rescue's staff, and callers without applications.review", async () => {
      const { deps } = depsFor();
      const req = {
        rescueId: RESCUE_ID,
        startsAt: new Date(Date.now() + 48 * HOUR_MS).toISOString(),
        durationMinutes: 60,
        visitType: 'home_check',
        mode: 'in_person',
      };
      await expect(
        createVisitSlot(deps, staffOf(OTHER_RESCUE_ID), req, rescueClient)
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      await expect(createVisitSlot(deps, adopter(), req, rescueClient)).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
      await expect(
        listVisitSlots(deps, staffOf(OTHER_RESCUE_ID), { rescueId: RESCUE_ID })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      const slotId = await seedSlot();
      await expect(
        deleteVisitSlot(deps, staffOf(OTHER_RESCUE_ID), { rescueId: RESCUE_ID, slotId })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    });

    it('refuses to delete a booked slot, and a slot of a different rescue', async () => {
      const { deps } = depsFor();
      const me = adopter();
      const applicationId = await seedApplication(me.userId);
      const slotId = await seedSlot();
      await bookVisitSlot(deps, me, { applicationId, slotId });

      await expect(
        deleteVisitSlot(deps, staffOf(RESCUE_ID), { rescueId: RESCUE_ID, slotId })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });

      const foreign = await seedSlot({ rescueId: OTHER_RESCUE_ID });
      await expect(
        deleteVisitSlot(deps, staffOf(RESCUE_ID), { rescueId: RESCUE_ID, slotId: foreign })
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('listing available slots', () => {
    it('lists only the rescue’s future, unbooked slots, soonest first', async () => {
      const { deps } = depsFor();
      const me = adopter();
      const applicationId = await seedApplication(me.userId);
      const later = await seedSlot({ hoursAhead: 96 });
      const sooner = await seedSlot({ hoursAhead: 48 });
      const taken = await seedSlot({ hoursAhead: 60 });
      await seedSlot({ hoursAhead: -2 });
      await seedSlot({ rescueId: OTHER_RESCUE_ID });
      const rival = adopter();
      await bookVisitSlot(deps, rival, {
        applicationId: await seedApplication(rival.userId),
        slotId: taken,
      });

      const res = await listAvailableVisitSlots(deps, me, { applicationId });

      expect(res.slots.map(s => s.slotId)).toEqual([sooner, later]);
    });

    it('narrows by visit type', async () => {
      const { deps } = depsFor();
      const me = adopter();
      const applicationId = await seedApplication(me.userId);
      await seedSlot({ visitType: 'meet_and_greet' });
      const check = await seedSlot({ visitType: 'home_check' });

      const res = await listAvailableVisitSlots(deps, me, {
        applicationId,
        visitType: 'home_check',
      });

      expect(res.slots.map(s => s.slotId)).toEqual([check]);
    });

    it('is closed to other adopters and to a draft application', async () => {
      const { deps } = depsFor();
      const owner = adopter();
      const draft = await seedApplication(owner.userId, { status: 'draft' });
      await expect(
        listAvailableVisitSlots(deps, owner, { applicationId: draft })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      const submitted = await seedApplication(owner.userId);
      await expect(
        listAvailableVisitSlots(deps, adopter(), { applicationId: submitted })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    });
  });

  describe('booking', () => {
    it('creates the visit and claims the slot together, leaving the application status alone', async () => {
      const { deps, nats } = depsFor();
      const me = adopter();
      const applicationId = await seedApplication(me.userId);
      const slotId = await seedSlot({ mode: 'video', checker: checkerId });
      await db.pool.query(`UPDATE visit_slots SET video_link = $2 WHERE slot_id = $1`, [
        slotId,
        'https://meet.example.org/room',
      ]);

      const res = await bookVisitSlot(deps, me, { applicationId, slotId });

      expect(res.visit).toMatchObject({
        applicationId,
        status: 'scheduled',
        visitType: 'meet_and_greet',
        mode: 'video',
        videoLink: 'https://meet.example.org/room',
      });
      // The adopter is not told who the checker is.
      expect(res.visit).not.toHaveProperty('assignedStaff');
      const { rows } = await db.pool.query<{
        slot_id: string;
        scheduled_at: Date;
        created_by: string;
        reschedule_count: number;
      }>(`SELECT slot_id, scheduled_at, created_by, reschedule_count FROM home_visits`);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        slot_id: slotId,
        created_by: me.userId,
        reschedule_count: 0,
      });
      const slot = await db.pool.query<{ starts_at: Date }>(
        `SELECT starts_at FROM visit_slots WHERE slot_id = $1`,
        [slotId]
      );
      expect(rows[0].scheduled_at.getTime()).toBe(slot.rows[0].starts_at.getTime());
      const transitions = await db.pool.query(
        `SELECT to_status FROM home_visit_status_transitions WHERE visit_id = $1`,
        [res.visit?.visitId]
      );
      expect(transitions.rows).toEqual([{ to_status: 'scheduled' }]);
      const status = await db.pool.query<{ status: string }>(
        `SELECT status FROM applications WHERE application_id = $1`,
        [applicationId]
      );
      expect(status.rows[0].status).toBe('submitted');
      expect(subjects(nats)).toEqual(
        expect.arrayContaining(['applications.visitBooked', 'applications.actionTaken'])
      );
    });

    it('leaves the visit without a checker when the slot has none preset', async () => {
      const { deps } = depsFor();
      const me = adopter();
      const res = await bookVisitSlot(deps, me, {
        applicationId: await seedApplication(me.userId),
        slotId: await seedSlot(),
      });
      expect(res.visit?.assignedStaff).toBeUndefined();
    });

    it('books a slot exactly once when many adopters race for it', async () => {
      const { deps } = depsFor();
      const slotId = await seedSlot();
      const racers = await Promise.all(
        Array.from({ length: 8 }, async () => {
          const me = adopter();
          return { me, applicationId: await seedApplication(me.userId) };
        })
      );

      const results = await Promise.allSettled(
        racers.map(({ me, applicationId }) => bookVisitSlot(deps, me, { applicationId, slotId }))
      );

      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      const failures = results.flatMap(r => (r.status === 'rejected' ? [r.reason] : []));
      expect(failures).toHaveLength(7);
      failures.forEach(reason => expect(reason).toMatchObject({ code: 'FAILED_PRECONDITION' }));
      expect(await openVisitsOnSlot(slotId)).toBe(1);
      expect((await db.pool.query('SELECT 1 FROM home_visits')).rowCount).toBe(1);
    });

    it('books once when the same adopter double-submits for one application', async () => {
      const { deps } = depsFor();
      const me = adopter();
      const applicationId = await seedApplication(me.userId);
      const [a, b] = [await seedSlot(), await seedSlot({ hoursAhead: 96 })];

      const results = await Promise.allSettled([
        bookVisitSlot(deps, me, { applicationId, slotId: a }),
        bookVisitSlot(deps, me, { applicationId, slotId: b }),
      ]);

      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      expect(
        (await db.pool.query(`SELECT 1 FROM home_visits WHERE status <> 'cancelled'`)).rowCount
      ).toBe(1);
    });

    it("refuses someone else's application, a draft, a closed application and a missing one", async () => {
      const { deps } = depsFor();
      const owner = adopter();
      const slotId = await seedSlot();

      const submitted = await seedApplication(owner.userId);
      await expect(
        bookVisitSlot(deps, adopter(), { applicationId: submitted, slotId })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      // Staff are not the adopter, whatever else they hold.
      await expect(
        bookVisitSlot(deps, staffOf(RESCUE_ID), { applicationId: submitted, slotId })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

      const draft = await seedApplication(owner.userId, { status: 'draft' });
      await expect(
        bookVisitSlot(deps, owner, { applicationId: draft, slotId })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

      for (const status of ['rejected', 'withdrawn', 'adopted']) {
        const closed = await seedApplication(owner.userId, { status });
        await expect(
          bookVisitSlot(deps, owner, { applicationId: closed, slotId })
        ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
      }

      await expect(
        bookVisitSlot(deps, owner, { applicationId: randomUUID(), slotId })
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(await openVisitsOnSlot(slotId)).toBe(0);
    });

    it('refuses a slot of another rescue, one in the past, one that does not exist', async () => {
      const { deps } = depsFor();
      const me = adopter();
      const applicationId = await seedApplication(me.userId);

      await expect(
        bookVisitSlot(deps, me, {
          applicationId,
          slotId: await seedSlot({ rescueId: OTHER_RESCUE_ID }),
        })
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(
        bookVisitSlot(deps, me, { applicationId, slotId: await seedSlot({ hoursAhead: -1 }) })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
      await expect(
        bookVisitSlot(deps, me, { applicationId, slotId: randomUUID() })
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('refuses a second open booking of the same visit type, but allows the other type', async () => {
      const { deps } = depsFor();
      const me = adopter();
      const applicationId = await seedApplication(me.userId);
      await bookVisitSlot(deps, me, { applicationId, slotId: await seedSlot() });

      await expect(
        bookVisitSlot(deps, me, { applicationId, slotId: await seedSlot({ hoursAhead: 96 }) })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
      await expect(
        bookVisitSlot(deps, me, {
          applicationId,
          slotId: await seedSlot({ visitType: 'home_check' }),
        })
      ).resolves.toBeDefined();
    });

    it('is backed by the database: two open visits cannot hold one slot, whatever the code does', async () => {
      const slotId = await seedSlot();
      const insertVisit = async () =>
        db.pool.query(
          `INSERT INTO home_visits
             (visit_id, application_id, scheduled_date, scheduled_time, slot_id)
           VALUES ($1, $2, current_date + 3, '10:00', $3)`,
          [randomUUID(), await seedApplication(randomUUID()), slotId]
        );
      await insertVisit();
      await expect(insertVisit()).rejects.toMatchObject({ code: '23505' });
    });

    it('frees the slot when staff cancel the visit through the status machine', async () => {
      const { deps } = depsFor();
      const me = adopter();
      const slotId = await seedSlot();
      const booked = await bookVisitSlot(deps, me, {
        applicationId: await seedApplication(me.userId),
        slotId,
      });
      await db.pool.query(
        `INSERT INTO home_visit_status_transitions (transition_id, visit_id, from_status, to_status)
         VALUES ($1, $2, 'scheduled', 'cancelled')`,
        [randomUUID(), booked.visit?.visitId]
      );

      const other = adopter();
      await expect(
        bookVisitSlot(deps, other, { applicationId: await seedApplication(other.userId), slotId })
      ).resolves.toBeDefined();
    });
  });

  describe('rescheduling', () => {
    const book = async (me: ReturnType<typeof adopter>, hoursAhead = 72) => {
      const { deps, nats } = depsFor();
      const applicationId = await seedApplication(me.userId);
      const slotId = await seedSlot({ hoursAhead });
      const res = await bookVisitSlot(deps, me, { applicationId, slotId });
      return { deps, nats, applicationId, slotId, visitId: res.visit?.visitId ?? '' };
    };

    it('moves the booking, frees the old slot and records the reason', async () => {
      const me = adopter();
      const { deps, nats, applicationId, slotId, visitId } = await book(me);
      const next = await seedSlot({ hoursAhead: 120 });

      const res = await rescheduleVisitBooking(deps, me, {
        applicationId,
        visitId,
        slotId: next,
        reason: 'Work shift changed',
      });

      expect(res.visit).toMatchObject({ visitId, status: 'scheduled' });
      expect(await openVisitsOnSlot(slotId)).toBe(0);
      expect(await openVisitsOnSlot(next)).toBe(1);
      const { rows } = await db.pool.query(
        `SELECT reschedule_count, reschedule_reason FROM home_visits WHERE visit_id = $1`,
        [visitId]
      );
      expect(rows).toEqual([{ reschedule_count: 1, reschedule_reason: 'Work shift changed' }]);
      expect(subjects(nats)).toEqual(
        expect.arrayContaining(['applications.visitRescheduled', 'applications.actionTaken'])
      );
      // The freed slot can be booked by someone else.
      const other = adopter();
      await expect(
        bookVisitSlot(deps, other, { applicationId: await seedApplication(other.userId), slotId })
      ).resolves.toBeDefined();
    });

    it('re-arms the visit reminder for the new time', async () => {
      const me = adopter();
      const { deps, applicationId, visitId } = await book(me);
      await db.pool.query(`UPDATE home_visits SET reminder_sent_at = now() WHERE visit_id = $1`, [
        visitId,
      ]);

      await rescheduleVisitBooking(deps, me, {
        applicationId,
        visitId,
        slotId: await seedSlot({ hoursAhead: 120 }),
        reason: 'Work shift changed',
      });

      const { rows } = await db.pool.query<{ reminder_sent_at: Date | null }>(
        `SELECT reminder_sent_at FROM home_visits WHERE visit_id = $1`,
        [visitId]
      );
      expect(rows[0].reminder_sent_at).toBeNull();
    });

    it('allows two reschedules and refuses the third', async () => {
      const me = adopter();
      const { deps, applicationId, visitId } = await book(me);

      for (const hours of [96, 120]) {
        await rescheduleVisitBooking(deps, me, {
          applicationId,
          visitId,
          slotId: await seedSlot({ hoursAhead: hours }),
          reason: 'Need another time',
        });
      }
      const third = await seedSlot({ hoursAhead: 144 });
      await expect(
        rescheduleVisitBooking(deps, me, {
          applicationId,
          visitId,
          slotId: third,
          reason: 'Need another time',
        })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
      expect(await openVisitsOnSlot(third)).toBe(0);
    });

    it('refuses inside 24 hours of the visit', async () => {
      const me = adopter();
      const { deps, applicationId, visitId, slotId } = await book(me, 20);
      const next = await seedSlot({ hoursAhead: 120 });

      await expect(
        rescheduleVisitBooking(deps, me, { applicationId, visitId, slotId: next, reason: 'Ill' })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
      expect(await openVisitsOnSlot(slotId)).toBe(1);
      expect(await openVisitsOnSlot(next)).toBe(0);
    });

    it('needs a reason, a different slot of the same type, and keeps the old slot when the new one is taken', async () => {
      const me = adopter();
      const { deps, applicationId, visitId, slotId } = await book(me);
      const next = await seedSlot({ hoursAhead: 120 });

      await expect(
        rescheduleVisitBooking(deps, me, { applicationId, visitId, slotId: next, reason: '  ' })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      await expect(
        rescheduleVisitBooking(deps, me, { applicationId, visitId, slotId, reason: 'Same' })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      await expect(
        rescheduleVisitBooking(deps, me, {
          applicationId,
          visitId,
          slotId: await seedSlot({ visitType: 'home_check' }),
          reason: 'Wrong type',
        })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });

      const other = adopter();
      await bookVisitSlot(deps, other, {
        applicationId: await seedApplication(other.userId),
        slotId: next,
      });
      await expect(
        rescheduleVisitBooking(deps, me, { applicationId, visitId, slotId: next, reason: 'Taken' })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
      expect(await openVisitsOnSlot(slotId)).toBe(1);
      const { rows } = await db.pool.query<{ reschedule_count: number }>(
        `SELECT reschedule_count FROM home_visits WHERE visit_id = $1`,
        [visitId]
      );
      expect(rows[0].reschedule_count).toBe(0);
    });

    it("refuses someone else's booking, and a visit staff scheduled by hand", async () => {
      const me = adopter();
      const { deps, applicationId, visitId } = await book(me);
      const next = await seedSlot({ hoursAhead: 120 });

      await expect(
        rescheduleVisitBooking(deps, adopter(), {
          applicationId,
          visitId,
          slotId: next,
          reason: 'Not mine',
        })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

      const manualId = randomUUID();
      await db.pool.query(
        `INSERT INTO home_visits (visit_id, application_id, scheduled_date, scheduled_time, scheduled_at)
         VALUES ($1, $2, current_date + 5, '10:00', now() + interval '5 days')`,
        [manualId, applicationId]
      );
      await expect(
        rescheduleVisitBooking(deps, me, {
          applicationId,
          visitId: manualId,
          slotId: next,
          reason: 'By hand',
        })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
      await expect(
        rescheduleVisitBooking(deps, me, {
          applicationId,
          visitId: randomUUID(),
          slotId: next,
          reason: 'Missing',
        })
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('review follow-ups', () => {
    const book = async (me: ReturnType<typeof adopter>, applicationId: string, slot: string) =>
      (await bookVisitSlot(depsFor().deps, me, { applicationId, slotId: slot })).visit?.visitId ??
      '';

    it('lets another adopter book a slot held by an application that was then withdrawn or rejected', async () => {
      for (const closed of ['withdrawn', 'rejected']) {
        const { deps } = depsFor();
        const first = adopter();
        const applicationId = await seedApplication(first.userId);
        const slotId = await seedSlot();
        await book(first, applicationId, slotId);
        await db.pool.query(
          `UPDATE applications SET status = $2::application_status WHERE application_id = $1`,
          [applicationId, closed]
        );

        const other = adopter();
        const otherApplication = await seedApplication(other.userId);
        const available = await listAvailableVisitSlots(deps, other, {
          applicationId: otherApplication,
        });
        expect(available.slots.map(s => s.slotId)).toContain(slotId);
        await expect(
          bookVisitSlot(deps, other, { applicationId: otherApplication, slotId })
        ).resolves.toBeDefined();
        expect(await openVisitsOnSlot(slotId)).toBe(1);
      }
    });

    it('lets staff delete a slot only a closed application was holding', async () => {
      const { deps } = depsFor();
      const me = adopter();
      const applicationId = await seedApplication(me.userId);
      const slotId = await seedSlot();
      await book(me, applicationId, slotId);
      await db.pool.query(
        `UPDATE applications SET status = 'withdrawn' WHERE application_id = $1`,
        [applicationId]
      );
      await expect(
        deleteVisitSlot(deps, staffOf(RESCUE_ID), { rescueId: RESCUE_ID, slotId })
      ).resolves.toEqual({});
    });

    it('keeps the adopter’s cancel reason out of the status transitions table', async () => {
      const { deps } = depsFor();
      const me = adopter();
      const applicationId = await seedApplication(me.userId);
      const visitId = await book(me, applicationId, await seedSlot());

      await cancelVisitBooking(deps, me, { applicationId, visitId, reason: 'Private detail' });

      const { rows } = await db.pool.query<{ reason: string | null }>(
        `SELECT reason FROM home_visit_status_transitions WHERE visit_id = $1`,
        [visitId]
      );
      expect(rows.map(r => r.reason)).toEqual([null, null]);
      const visit = await db.pool.query<{ cancelled_reason: string }>(
        `SELECT cancelled_reason FROM home_visits WHERE visit_id = $1`,
        [visitId]
      );
      expect(visit.rows[0].cancelled_reason).toBe('Private detail');
    });

    it('counts cancels and reschedules together per application, so cancel and rebook cannot reset it', async () => {
      const { deps } = depsFor();
      const me = adopter();
      const applicationId = await seedApplication(me.userId);
      const first = await book(me, applicationId, await seedSlot());
      await cancelVisitBooking(deps, me, { applicationId, visitId: first, reason: 'One' });

      const second = await book(me, applicationId, await seedSlot({ hoursAhead: 96 }));
      await rescheduleVisitBooking(deps, me, {
        applicationId,
        visitId: second,
        slotId: await seedSlot({ hoursAhead: 120 }),
        reason: 'Two',
      });

      const spare = await seedSlot({ hoursAhead: 144 });
      await expect(
        rescheduleVisitBooking(deps, me, {
          applicationId,
          visitId: second,
          slotId: spare,
          reason: 'Three',
        })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
      await expect(
        cancelVisitBooking(deps, me, { applicationId, visitId: second, reason: 'Three' })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
      expect(await openVisitsOnSlot(spare)).toBe(0);
    });

    it('does not count staff cancellations, nor another application’s changes', async () => {
      const { deps } = depsFor();
      const me = adopter();
      const applicationId = await seedApplication(me.userId);
      const first = await book(me, applicationId, await seedSlot());
      await db.pool.query(
        `INSERT INTO home_visit_status_transitions (transition_id, visit_id, from_status, to_status)
         VALUES ($1, $2, 'scheduled', 'cancelled')`,
        [randomUUID(), first]
      );
      const second = await book(me, applicationId, await seedSlot({ hoursAhead: 96 }));
      for (const hours of [120, 144]) {
        await rescheduleVisitBooking(deps, me, {
          applicationId,
          visitId: second,
          slotId: await seedSlot({ hoursAhead: hours }),
          reason: 'Move',
        });
      }

      const otherApplication = await seedApplication(me.userId);
      const third = await book(me, otherApplication, await seedSlot({ hoursAhead: 100 }));
      await expect(
        cancelVisitBooking(deps, me, {
          applicationId: otherApplication,
          visitId: third,
          reason: 'Ok',
        })
      ).resolves.toBeDefined();
    });

    it('keeps a hand-set video link when the new slot has none, and drops it for an in-person slot', async () => {
      const { deps } = depsFor();
      const me = adopter();
      const applicationId = await seedApplication(me.userId);
      const visitId = await book(me, applicationId, await seedSlot({ mode: 'video' }));
      await db.pool.query(`UPDATE home_visits SET video_link = $2 WHERE visit_id = $1`, [
        visitId,
        'https://meet.example.org/hand-set',
      ]);

      const moved = await rescheduleVisitBooking(deps, me, {
        applicationId,
        visitId,
        slotId: await seedSlot({ mode: 'video', hoursAhead: 96 }),
        reason: 'Move',
      });
      expect(moved.visit?.videoLink).toBe('https://meet.example.org/hand-set');

      const inPerson = await rescheduleVisitBooking(deps, me, {
        applicationId,
        visitId,
        slotId: await seedSlot({ mode: 'in_person', hoursAhead: 120 }),
        reason: 'Move again',
      });
      expect(inPerson.visit?.videoLink).toBeUndefined();
      expect(inPerson.visit?.mode).toBe('in_person');
    });
  });

  describe('second review follow-ups', () => {
    const book = async (me: ReturnType<typeof adopter>, applicationId: string, slot: string) =>
      (await bookVisitSlot(depsFor().deps, me, { applicationId, slotId: slot })).visit?.visitId ??
      '';
    const isHandlerError = (reason: unknown): boolean =>
      typeof reason === 'object' &&
      reason !== null &&
      (reason as { name?: string }).name === 'HandlerError';

    // A withdrawn application's visit still points at the slot. Staff cancelling that visit
    // through UpdateHomeVisit (visit row, then slot) races whatever claims or deletes the slot
    // (which must take its locks in the same order). Any raw database error, a deadlock above all,
    // is a failure.
    const staleHolder = async () => {
      const first = adopter();
      const applicationId = await seedApplication(first.userId);
      const slotId = await seedSlot();
      const visitId = await book(first, applicationId, slotId);
      await db.pool.query(
        `UPDATE applications SET status = 'withdrawn' WHERE application_id = $1`,
        [applicationId]
      );
      return { applicationId, slotId, visitId };
    };
    const staffCancel = (applicationId: string, visitId: string) =>
      updateHomeVisit(
        depsFor().deps,
        staffOf(RESCUE_ID),
        { applicationId, visitId, status: 'cancelled', cancelledReason: 'Staff' },
        rescueClient
      );
    const expectNoRawErrors = (results: PromiseSettledResult<unknown>[]) =>
      results.forEach(r => {
        if (r.status === 'rejected') {
          expect(isHandlerError(r.reason), String(r.reason)).toBe(true);
        }
      });

    it.each([
      [
        'a new booking',
        async (slotId: string) => {
          const other = adopter();
          return bookVisitSlot(depsFor().deps, other, {
            applicationId: await seedApplication(other.userId),
            slotId,
          });
        },
      ],
      [
        'a reschedule into the slot',
        async (slotId: string) => {
          const other = adopter();
          const applicationId = await seedApplication(other.userId);
          const visitId = await book(other, applicationId, await seedSlot({ hoursAhead: 96 }));
          return rescheduleVisitBooking(depsFor().deps, other, {
            applicationId,
            visitId,
            slotId,
            reason: 'Move',
          });
        },
      ],
      [
        'staff deleting the slot',
        async (slotId: string) =>
          deleteVisitSlot(depsFor().deps, staffOf(RESCUE_ID), { rescueId: RESCUE_ID, slotId }),
      ],
    ])('never deadlocks staff cancelling a stale visit against %s', async (_label, contender) => {
      for (let i = 0; i < 12; i++) {
        const { applicationId, slotId, visitId } = await staleHolder();
        expectNoRawErrors(
          await Promise.allSettled([staffCancel(applicationId, visitId), contender(slotId)])
        );
      }
    });

    // Two live holders: the slot a reschedule targets is held by a visit whose own transaction may
    // be moving it away at the same moment. Every rejection must be a clean HandlerError.
    const liveHolder = async (hoursAhead: number) => {
      const me = adopter();
      const applicationId = await seedApplication(me.userId);
      const slotId = await seedSlot({ hoursAhead });
      const visitId = await book(me, applicationId, slotId);
      return { me, applicationId, slotId, visitId };
    };

    it('never deadlocks two live holders rescheduling into each other’s slots', async () => {
      for (let i = 0; i < 15; i++) {
        const a = await liveHolder(72);
        const b = await liveHolder(96);
        const results = await Promise.allSettled([
          rescheduleVisitBooking(depsFor().deps, a.me, {
            applicationId: a.applicationId,
            visitId: a.visitId,
            slotId: b.slotId,
            reason: 'Swap',
          }),
          rescheduleVisitBooking(depsFor().deps, b.me, {
            applicationId: b.applicationId,
            visitId: b.visitId,
            slotId: a.slotId,
            reason: 'Swap',
          }),
        ]);
        expectNoRawErrors(results);
      }
    });

    it('never deadlocks a reschedule into a slot whose holder cancels or moves away', async () => {
      for (let i = 0; i < 15; i++) {
        const a = await liveHolder(72);
        const b = await liveHolder(96);
        const spare = await seedSlot({ hoursAhead: 120 });
        const awayFromB =
          i % 2 === 0
            ? cancelVisitBooking(depsFor().deps, b.me, {
                applicationId: b.applicationId,
                visitId: b.visitId,
                reason: 'Cancel',
              })
            : rescheduleVisitBooking(depsFor().deps, b.me, {
                applicationId: b.applicationId,
                visitId: b.visitId,
                slotId: spare,
                reason: 'Away',
              });
        expectNoRawErrors(
          await Promise.allSettled([
            rescheduleVisitBooking(depsFor().deps, a.me, {
              applicationId: a.applicationId,
              visitId: a.visitId,
              slotId: b.slotId,
              reason: 'Into B',
            }),
            awayFromB,
          ])
        );
      }
    });

    it('cancels a closed application’s visit properly when its slot is claimed', async () => {
      const { deps, nats } = depsFor();
      const { slotId, visitId } = await staleHolder();
      const other = adopter();
      await bookVisitSlot(deps, other, {
        applicationId: await seedApplication(other.userId),
        slotId,
      });

      const { rows } = await db.pool.query<{ status: string; adopter_cancelled: boolean }>(
        `SELECT status, adopter_cancelled FROM home_visits WHERE visit_id = $1`,
        [visitId]
      );
      expect(rows[0]).toEqual({ status: 'cancelled', adopter_cancelled: false });
      const transitions = await db.pool.query(
        `SELECT to_status, reason, transitioned_by FROM home_visit_status_transitions
          WHERE visit_id = $1 ORDER BY transitioned_at`,
        [visitId]
      );
      expect(transitions.rows.map(r => r.to_status)).toEqual(['scheduled', 'cancelled']);
      expect(transitions.rows[1]).toMatchObject({ reason: null, transitioned_by: null });
      expect(subjects(nats)).toContain('applications.visitCancelled');
    });

    it('does not hand one adopter’s preset video link to another through a reschedule', async () => {
      const { deps } = depsFor();
      const a = adopter();
      const applicationId = await seedApplication(a.userId);
      const s1 = await seedSlot({ mode: 'video' });
      await db.pool.query(`UPDATE visit_slots SET video_link = $2 WHERE slot_id = $1`, [
        s1,
        'https://meet.example.org/s1',
      ]);
      const s2 = await seedSlot({ mode: 'video', hoursAhead: 96 });
      const visitId = await book(a, applicationId, s1);

      const moved = await rescheduleVisitBooking(deps, a, {
        applicationId,
        visitId,
        slotId: s2,
        reason: 'Move',
      });
      expect(moved.visit?.videoLink).toBeUndefined();

      const b = adopter();
      const booked = await bookVisitSlot(deps, b, {
        applicationId: await seedApplication(b.userId),
        slotId: s1,
      });
      expect(booked.visit?.videoLink).toBe('https://meet.example.org/s1');
      const { rows } = await db.pool.query<{ video_link: string | null }>(
        `SELECT video_link FROM home_visits WHERE visit_id = $1`,
        [visitId]
      );
      expect(rows[0].video_link).toBeNull();
    });
  });

  describe('cancelling', () => {
    it('cancels, records the reason and frees the slot', async () => {
      const me = adopter();
      const { deps, nats } = depsFor();
      const applicationId = await seedApplication(me.userId);
      const slotId = await seedSlot();
      const { visit } = await bookVisitSlot(deps, me, { applicationId, slotId });

      const res = await cancelVisitBooking(deps, me, {
        applicationId,
        visitId: visit?.visitId ?? '',
        reason: 'Moved house',
      });

      expect(res.visit).toMatchObject({ status: 'cancelled' });
      const stored = await db.pool.query(
        `SELECT cancelled_reason FROM home_visits WHERE visit_id = $1`,
        [visit?.visitId]
      );
      expect(stored.rows).toEqual([{ cancelled_reason: 'Moved house' }]);
      expect(await openVisitsOnSlot(slotId)).toBe(0);
      const available = await listAvailableVisitSlots(deps, me, { applicationId });
      expect(available.slots.map(s => s.slotId)).toEqual([slotId]);
      const transitions = await db.pool.query(
        `SELECT to_status, reason FROM home_visit_status_transitions
          WHERE visit_id = $1 ORDER BY transitioned_at`,
        [visit?.visitId]
      );
      expect(transitions.rows.map(r => r.to_status)).toEqual(['scheduled', 'cancelled']);
      expect(subjects(nats)).toEqual(
        expect.arrayContaining(['applications.visitCancelled', 'applications.actionTaken'])
      );
    });

    it('refuses inside 24 hours, without a reason, twice, and for someone else', async () => {
      const me = adopter();
      const { deps } = depsFor();
      const applicationId = await seedApplication(me.userId);
      const soon = await bookVisitSlot(deps, me, {
        applicationId,
        slotId: await seedSlot({ hoursAhead: 20 }),
      });
      await expect(
        cancelVisitBooking(deps, me, {
          applicationId,
          visitId: soon.visit?.visitId ?? '',
          reason: 'Too late',
        })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });

      const later = await bookVisitSlot(deps, me, {
        applicationId,
        slotId: await seedSlot({ visitType: 'home_check', hoursAhead: 72 }),
      });
      const visitId = later.visit?.visitId ?? '';
      await expect(
        cancelVisitBooking(deps, me, { applicationId, visitId, reason: '' })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      await expect(
        cancelVisitBooking(deps, adopter(), { applicationId, visitId, reason: 'Not mine' })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

      await cancelVisitBooking(deps, me, { applicationId, visitId, reason: 'Changed mind' });
      await expect(
        cancelVisitBooking(deps, me, { applicationId, visitId, reason: 'Again' })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    });
  });
});
