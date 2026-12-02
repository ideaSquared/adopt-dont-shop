import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import {
  APPLICATIONS_APPROVE,
  APPLICATIONS_REJECT,
  APPLICATIONS_UPDATE,
  type RescueId,
  type UserId,
} from '@adopt-dont-shop/lib.types';
import { createLogger, memorySink } from '@adopt-dont-shop/observability';
import { ApplicationsV1, PetsV1 } from '@adopt-dont-shop/proto';
import { makeNatsDouble, testPrincipal } from '@adopt-dont-shop/test-utils';

import { LOG_FIELDS } from '../logger.js';

import type { HandlerDeps } from './adapter.js';
import type { PetsClient } from './pets-client.js';
import { approve, reject, withdraw } from './review-handlers.js';

// Declining, withdrawing or approving frees a slot on a capped pet; the next waitlisted adopter
// is invited in the same transaction (#1918). The fake database below answers the SQL the
// handlers issue from one shared `world`, so several decisions in a row see each other's
// effects, like the real tables would.

const PET = 'pet-1';
const RESCUE = 'rescue-1';

type Entry = {
  entryId: string;
  userId: string;
  status: 'waiting' | 'invited' | 'left' | 'expired';
  createdAt: Date;
  inviteExpiresAt: Date | null;
};

type World = { openApplications: number; entries: Entry[] };

const waitingEntry = (n: number): Entry => ({
  entryId: `entry-${n}`,
  userId: `usr-waiting-${n}`,
  status: 'waiting',
  createdAt: new Date(2026, 0, n),
  inviteExpiresAt: null,
});

const ev = (type: string, version: number, extra: Record<string, unknown> = {}) => ({
  event_type: type,
  version,
  event_data: { type, applicationId: 'app-1', at: `2026-06-0${version}T12:00:00.000Z`, ...extra },
});

// home_visit_completed: ready for approve / reject; also withdrawable.
const decidableStream = () => [
  ev('draftCreated', 1, { adopterId: 'usr-adopter', petId: PET, rescueId: RESCUE }),
  ev('draftSubmitted', 2),
  ev('reviewStarted', 3, { actorUserId: 'usr-staff', note: null }),
  ev('homeVisitScheduled', 4, {
    scheduledAt: '2026-06-10T14:00:00.000Z',
    actorUserId: 'usr-staff',
    note: null,
  }),
  ev('homeVisitCompleted', 5, { outcome: 'passed', actorUserId: 'usr-staff', notes: null }),
];

function setup(world: World, nats = makeNatsDouble()) {
  const sql: string[] = [];
  const query = vi.fn(async (text: string, params: unknown[] = []) => {
    sql.push(text);
    if (text.includes('FROM application_events')) {
      return { rows: decidableStream() };
    }
    if (text.includes('SELECT 1 AS one FROM application_waitlist_entries')) {
      return { rows: world.entries.some(e => e.status === 'waiting') ? [{ one: 1 }] : [] };
    }
    if (text.includes('open_applications')) {
      return {
        rows: [
          {
            open_applications: world.openApplications,
            open_invites: world.entries.filter(e => e.status === 'invited').length,
          },
        ],
      };
    }
    if (text.includes("SET status = 'expired'")) {
      const closed = world.entries.filter(e => e.status === 'waiting' || e.status === 'invited');
      closed.forEach(e => {
        e.status = 'expired';
      });
      return { rows: closed.map(e => ({ entry_id: e.entryId, rescue_id: RESCUE })) };
    }
    if (text.includes("SET status = 'invited'")) {
      const limit = Number(params[1]);
      const next = world.entries
        .filter(e => e.status === 'waiting')
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .slice(0, limit);
      next.forEach(e => {
        e.status = 'invited';
        e.inviteExpiresAt = new Date(Date.UTC(2026, 5, 3, 12));
      });
      return {
        rows: next.map(e => ({
          entry_id: e.entryId,
          rescue_id: RESCUE,
          user_id: e.userId,
          invite_expires_at: e.inviteExpiresAt,
          created_at: e.createdAt,
        })),
      };
    }
    return { rows: [], rowCount: 1 };
  });
  const client = { query, release: vi.fn() };
  const pool = { connect: vi.fn().mockResolvedValue(client), query };
  const deps: HandlerDeps = {
    pool: pool as unknown as Pool,
    nats: nats.connection,
  };
  return { deps, nats, sql };
}

const petsWithCap = (cap: number | undefined) =>
  ({
    getPet: vi.fn().mockResolvedValue({ pet: { rescueId: RESCUE, maxOpenApplications: cap } }),
    close: vi.fn(),
  }) as unknown as PetsClient;

const makeSlotFreed = (petsClient: PetsClient) => {
  const sink = memorySink();
  const logger = createLogger({ serviceName: 'test', fields: LOG_FIELDS, sink });
  return { slotFreed: { petsClient, logger }, sink };
};

// rescueId is a branded string, and a literal has no runtime brand.
const STAFF = testPrincipal({
  userId: 'usr-staff' as UserId,
  roles: ['rescue_staff'],
  rescueId: RESCUE as RescueId,
  permissions: [APPLICATIONS_APPROVE, APPLICATIONS_REJECT, APPLICATIONS_UPDATE],
});

const ADOPTER = testPrincipal({
  userId: 'usr-adopter' as UserId,
  roles: ['adopter'],
  permissions: [APPLICATIONS_UPDATE],
});

type Envelope = { type?: string; payload: Record<string, unknown> };

const published = (nats: ReturnType<typeof makeNatsDouble>, subject: string): Envelope[] =>
  nats.published
    .filter(c => c.subject === subject && c.data !== undefined)
    .map(c => JSON.parse(new TextDecoder().decode(c.data)));

const REJECT = { applicationId: 'app-1', reason: 'Home unsuitable' };

describe('inviting the next waitlisted adopter when a slot opens', () => {
  it('declining invites exactly the first waiting adopter, holding the slot for 48 hours', async () => {
    const world: World = { openApplications: 1, entries: [waitingEntry(2), waitingEntry(1)] };
    const { deps, nats } = setup(world);
    // The decline has already left the open statuses by the time the hook counts.
    world.openApplications = 0;
    const { slotFreed } = makeSlotFreed(petsWithCap(1));

    await reject(deps, STAFF, REJECT, slotFreed);

    expect(world.entries.map(e => [e.entryId, e.status])).toEqual([
      ['entry-2', 'waiting'],
      ['entry-1', 'invited'],
    ]);
    const invites = published(nats, 'applications.waitlistInvited');
    expect(invites).toHaveLength(1);
    expect(invites[0].payload).toEqual({
      entryId: 'entry-1',
      petId: PET,
      rescueId: RESCUE,
      userId: 'usr-waiting-1',
      inviteExpiresAt: '2026-06-03T12:00:00.000Z',
    });
  });

  it('withdrawing invites the first waiting adopter too', async () => {
    const world: World = { openApplications: 0, entries: [waitingEntry(1), waitingEntry(2)] };
    const { deps, nats } = setup(world);
    const { slotFreed } = makeSlotFreed(petsWithCap(1));

    await withdraw(deps, ADOPTER, { applicationId: 'app-1' }, slotFreed);

    expect(world.entries.map(e => e.status)).toEqual(['invited', 'waiting']);
    expect(published(nats, 'applications.waitlistInvited')).toHaveLength(1);
  });

  it('approving frees a slot as well, so it invites too', async () => {
    const world: World = { openApplications: 0, entries: [waitingEntry(1)] };
    const { deps, nats } = setup(world);
    const { slotFreed } = makeSlotFreed(petsWithCap(1));

    await approve(deps, STAFF, { applicationId: 'app-1' }, slotFreed);

    expect(world.entries[0].status).toBe('invited');
    expect(published(nats, 'applications.waitlistInvited')).toHaveLength(1);
  });

  it('approving after the pet is adopted closes the waitlist instead of inviting', async () => {
    const world: World = { openApplications: 0, entries: [waitingEntry(1), waitingEntry(2)] };
    const { deps, nats } = setup(world);
    const petsClient = {
      getPet: vi.fn().mockResolvedValue({
        pet: {
          rescueId: RESCUE,
          maxOpenApplications: 1,
          status: PetsV1.PetStatus.PET_STATUS_ADOPTED,
        },
      }),
      close: vi.fn(),
    } as unknown as PetsClient;
    const { slotFreed } = makeSlotFreed(petsClient);

    await approve(deps, STAFF, { applicationId: 'app-1' }, slotFreed);

    expect(world.entries.map(e => e.status)).toEqual(['expired', 'expired']);
    expect(published(nats, 'applications.waitlistInvited')).toHaveLength(0);
  });

  it('three declines invite three people, in the order they joined', async () => {
    const world: World = {
      openApplications: 3,
      entries: [waitingEntry(3), waitingEntry(1), waitingEntry(4), waitingEntry(2)],
    };
    const { slotFreed } = makeSlotFreed(petsWithCap(3));
    const nats = makeNatsDouble();

    for (const remaining of [2, 1, 0]) {
      world.openApplications = remaining;
      await reject(setup(world, nats).deps, STAFF, REJECT, slotFreed);
    }

    expect(published(nats, 'applications.waitlistInvited').map(e => e.payload.entryId)).toEqual([
      'entry-1',
      'entry-2',
      'entry-3',
    ]);
    expect(world.entries.find(e => e.entryId === 'entry-4')?.status).toBe('waiting');
  });

  it('does not over-invite when the pet is still at its cap after the decision', async () => {
    const world: World = { openApplications: 2, entries: [waitingEntry(1)] };
    const { deps, nats } = setup(world);
    const { slotFreed } = makeSlotFreed(petsWithCap(2));

    await reject(deps, STAFF, REJECT, slotFreed);

    expect(world.entries[0].status).toBe('waiting');
    expect(published(nats, 'applications.waitlistInvited')).toHaveLength(0);
  });

  it('counts an open invite against the cap, so a second decline cannot double-book a slot', async () => {
    const invited: Entry = { ...waitingEntry(1), status: 'invited' };
    const world: World = { openApplications: 0, entries: [invited, waitingEntry(2)] };
    const { deps } = setup(world);
    const { slotFreed } = makeSlotFreed(petsWithCap(1));

    await reject(deps, STAFF, REJECT, slotFreed);

    expect(world.entries[1].status).toBe('waiting');
  });

  it('takes the per-pet capacity lock before counting and inviting', async () => {
    const world: World = { openApplications: 0, entries: [waitingEntry(1)] };
    const { deps, sql } = setup(world);
    const { slotFreed } = makeSlotFreed(petsWithCap(1));

    await reject(deps, STAFF, REJECT, slotFreed);

    const lock = sql.findIndex(s => s.includes('pg_advisory_xact_lock'));
    expect(lock).toBeGreaterThan(-1);
    expect(sql.findIndex(s => s.includes('open_applications'))).toBeGreaterThan(lock);
    expect(sql.findIndex(s => s.includes("SET status = 'invited'"))).toBeGreaterThan(lock);
  });

  it('invites nobody and publishes nothing for a pet without a cap', async () => {
    const world: World = { openApplications: 0, entries: [waitingEntry(1)] };
    const { deps, nats } = setup(world);
    const { slotFreed } = makeSlotFreed(petsWithCap(undefined));

    await reject(deps, STAFF, REJECT, slotFreed);

    expect(world.entries[0].status).toBe('waiting');
    expect(published(nats, 'applications.waitlistInvited')).toHaveLength(0);
  });

  it('invites nobody, and never asks service.pets, when nobody is waiting', async () => {
    const world: World = { openApplications: 0, entries: [] };
    const { deps, nats } = setup(world);
    const petsClient = petsWithCap(1);
    const { slotFreed } = makeSlotFreed(petsClient);

    await reject(deps, STAFF, REJECT, slotFreed);

    expect(petsClient.getPet).not.toHaveBeenCalled();
    expect(published(nats, 'applications.waitlistInvited')).toHaveLength(0);
  });

  it('still declines when the pets lookup fails, and logs it without personal data', async () => {
    const world: World = { openApplications: 0, entries: [waitingEntry(1)] };
    const { deps, nats } = setup(world);
    const petsClient = {
      getPet: vi.fn().mockRejectedValue(Object.assign(new Error('down'), { code: 14 })),
      close: vi.fn(),
    } as unknown as PetsClient;
    const { slotFreed, sink } = makeSlotFreed(petsClient);

    const res = await reject(deps, STAFF, REJECT, slotFreed);

    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_REJECTED
    );
    expect(published(nats, 'applications.rejected')).toHaveLength(1);
    expect(world.entries[0].status).toBe('waiting');
    expect(published(nats, 'applications.waitlistInvited')).toHaveLength(0);
    expect(sink.events.map(e => e.message)).toContain(
      'waitlist invite skipped, pet cap lookup failed'
    );
    expect(JSON.stringify(sink.events)).not.toContain('usr-waiting-1');
  });

  it('audits the invite with ids and status only, and no actor', async () => {
    const world: World = { openApplications: 0, entries: [waitingEntry(1)] };
    const { deps, nats } = setup(world);
    const { slotFreed } = makeSlotFreed(petsWithCap(1));

    await reject(deps, STAFF, REJECT, slotFreed);

    const audit = published(nats, 'applications.actionTaken').find(
      e => e.payload.aggregateType === 'application_waitlist_entry'
    );
    expect(audit?.payload).toMatchObject({
      aggregateId: 'entry-1',
      action: 'invite',
      payload: { petId: PET, rescueId: RESCUE, status: 'invited' },
    });
    expect(audit?.payload.actorUserId).toBeUndefined();
    expect(JSON.stringify(audit)).not.toContain('usr-waiting-1');
  });

  it('leaves the waitlist alone when the handler is called without the invite wiring', async () => {
    const world: World = { openApplications: 0, entries: [waitingEntry(1)] };
    const { deps, nats } = setup(world);

    await reject(deps, STAFF, REJECT);

    expect(world.entries[0].status).toBe('waiting');
    expect(published(nats, 'applications.waitlistInvited')).toHaveLength(0);
  });
});
