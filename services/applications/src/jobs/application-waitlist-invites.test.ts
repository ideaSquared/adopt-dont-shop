import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import { createLogger, memorySink } from '@adopt-dont-shop/observability';
import { PetsV1 } from '@adopt-dont-shop/proto';
import { makeNatsDouble } from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from '../grpc/adapter.js';
import type { PetsClient } from '../grpc/pets-client.js';
import { LOG_FIELDS } from '../logger.js';
import { processWaitlistInvites } from './application-waitlist-invites.js';

// The job passes an expired invite on to the next person and fills any free slot a handler
// missed. A shared `world` stands in for the tables so the expiry's effect is visible to the
// invite step that follows it.

const RESCUE = 'rescue-1';

type Entry = {
  entryId: string;
  petId: string;
  userId: string;
  status: 'waiting' | 'invited' | 'expired';
  createdAt: Date;
  expired: boolean; // invite_expires_at <= now()
};

const entry = (petId: string, n: number, over: Partial<Entry> = {}): Entry => ({
  entryId: `${petId}-entry-${n}`,
  petId,
  userId: `usr-${petId}-${n}`,
  status: 'waiting',
  createdAt: new Date(2026, 0, n),
  expired: false,
  ...over,
});

type World = { entries: Entry[]; openApplications: Record<string, number> };

type PetState = { status?: number; archived?: boolean };

function setup(
  world: World,
  caps: Record<string, number | undefined | 'fail'>,
  pets: Record<string, PetState> = {}
) {
  const nats = makeNatsDouble();
  const query = vi.fn(async (text: string, params: unknown[] = []) => {
    if (
      text.includes("status IN ('waiting', 'invited')") &&
      text.includes("SET status = 'expired'")
    ) {
      const petId = String(params[0]);
      const closed = world.entries.filter(
        e => e.petId === petId && (e.status === 'waiting' || e.status === 'invited')
      );
      closed.forEach(e => {
        e.status = 'expired';
      });
      return { rows: closed.map(e => ({ entry_id: e.entryId, rescue_id: RESCUE })) };
    }
    if (text.includes("SET status = 'expired'")) {
      const stale = world.entries.filter(e => e.status === 'invited' && e.expired);
      stale.forEach(e => {
        e.status = 'expired';
      });
      return {
        rows: stale.map(e => ({ entry_id: e.entryId, pet_id: e.petId, rescue_id: RESCUE })),
      };
    }
    if (text.includes('SELECT DISTINCT pet_id')) {
      const pets = [
        ...new Set(world.entries.filter(e => e.status === 'waiting').map(e => e.petId)),
      ];
      return { rows: pets.map(pet_id => ({ pet_id })) };
    }
    if (text.includes('open_applications')) {
      const petId = String(params[0]);
      return {
        rows: [
          {
            open_applications: world.openApplications[petId] ?? 0,
            open_invites: world.entries.filter(
              e => e.petId === petId && e.status === 'invited' && !e.expired
            ).length,
          },
        ],
      };
    }
    if (text.includes("SET status = 'invited'")) {
      const [petId, limit] = params as [string, number];
      const next = world.entries
        .filter(e => e.petId === petId && e.status === 'waiting')
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .slice(0, limit);
      next.forEach(e => {
        e.status = 'invited';
      });
      return {
        rows: next.map(e => ({
          entry_id: e.entryId,
          rescue_id: RESCUE,
          user_id: e.userId,
          invite_expires_at: new Date(Date.UTC(2026, 5, 3, 12)),
          created_at: e.createdAt,
        })),
      };
    }
    return { rows: [], rowCount: 1 };
  });
  const client = { query, release: vi.fn() };
  const pool = { connect: vi.fn().mockResolvedValue(client), query };
  const deps: HandlerDeps = { pool: pool as unknown as Pool, nats: nats.connection };
  const petsClient = {
    getPet: vi.fn(async ({ petId }: { petId: string }) => {
      const cap = caps[petId];
      if (cap === 'fail') {
        throw Object.assign(new Error('down'), { code: 14 });
      }
      return { pet: { rescueId: RESCUE, maxOpenApplications: cap, ...pets[petId] } };
    }),
    close: vi.fn(),
  } as unknown as PetsClient;
  const sink = memorySink();
  const logger = createLogger({ serviceName: 'test', fields: LOG_FIELDS, sink });
  const invitedIds = () =>
    nats.published
      .filter(c => c.subject === 'applications.waitlistInvited' && c.data !== undefined)
      .map(c => JSON.parse(new TextDecoder().decode(c.data)).payload.entryId);
  const audits = () =>
    nats.published
      .filter(c => c.subject === 'applications.actionTaken' && c.data !== undefined)
      .map(c => JSON.parse(new TextDecoder().decode(c.data)).payload);
  return { deps, petsClient, logger, sink, invitedIds, audits };
}

describe('processWaitlistInvites', () => {
  it('passes an expired invite on to the next waiting adopter', async () => {
    const world: World = {
      entries: [entry('pet-1', 1, { status: 'invited', expired: true }), entry('pet-1', 2)],
      openApplications: { 'pet-1': 0 },
    };
    const { deps, petsClient, logger, invitedIds } = setup(world, { 'pet-1': 1 });

    const result = await processWaitlistInvites(deps, petsClient, logger);

    expect(result).toEqual({ expiredCount: 1, invitedCount: 1 });
    expect(world.entries.map(e => e.status)).toEqual(['expired', 'invited']);
    expect(invitedIds()).toEqual(['pet-1-entry-2']);
  });

  it('audits the expiry and the invite with ids and status only, and no actor', async () => {
    const world: World = {
      entries: [entry('pet-1', 1, { status: 'invited', expired: true }), entry('pet-1', 2)],
      openApplications: { 'pet-1': 0 },
    };
    const { deps, petsClient, logger, audits } = setup(world, { 'pet-1': 1 });

    await processWaitlistInvites(deps, petsClient, logger);

    const waitlistAudits = audits().filter(a => a.aggregateType === 'application_waitlist_entry');
    expect(waitlistAudits.map(a => [a.aggregateId, a.action, a.payload.status])).toEqual([
      ['pet-1-entry-1', 'expire', 'expired'],
      ['pet-1-entry-2', 'invite', 'invited'],
    ]);
    expect(waitlistAudits.every(a => a.actorUserId === undefined)).toBe(true);
    expect(JSON.stringify(waitlistAudits)).not.toContain('usr-');
  });

  it('expires the last invite without inviting anyone when nobody else is waiting', async () => {
    const world: World = {
      entries: [entry('pet-1', 1, { status: 'invited', expired: true })],
      openApplications: { 'pet-1': 0 },
    };
    const { deps, petsClient, logger, invitedIds } = setup(world, { 'pet-1': 1 });

    expect(await processWaitlistInvites(deps, petsClient, logger)).toEqual({
      expiredCount: 1,
      invitedCount: 0,
    });
    expect(invitedIds()).toEqual([]);
  });

  it('invites for a free slot nobody was invited to (a missed hook), one entry per free slot, oldest first', async () => {
    const world: World = {
      entries: [entry('pet-1', 3), entry('pet-1', 1), entry('pet-1', 2)],
      openApplications: { 'pet-1': 1 },
    };
    const { deps, petsClient, logger, invitedIds } = setup(world, { 'pet-1': 3 });

    const result = await processWaitlistInvites(deps, petsClient, logger);

    expect(result.invitedCount).toBe(2);
    expect(invitedIds()).toEqual(['pet-1-entry-1', 'pet-1-entry-2']);
    expect(world.entries.find(e => e.entryId === 'pet-1-entry-3')?.status).toBe('waiting');
  });

  it('does nothing while an unexpired invite or an open application holds the slot', async () => {
    const world: World = {
      entries: [entry('pet-1', 1, { status: 'invited' }), entry('pet-1', 2)],
      openApplications: { 'pet-1': 0 },
    };
    const { deps, petsClient, logger, invitedIds } = setup(world, { 'pet-1': 1 });

    expect(await processWaitlistInvites(deps, petsClient, logger)).toEqual({
      expiredCount: 0,
      invitedCount: 0,
    });
    expect(invitedIds()).toEqual([]);
  });

  it('skips pets without a cap and keeps going when one pets lookup fails', async () => {
    const world: World = {
      entries: [entry('pet-uncapped', 1), entry('pet-down', 1), entry('pet-ok', 1)],
      openApplications: {},
    };
    const { deps, petsClient, logger, sink, invitedIds } = setup(world, {
      'pet-uncapped': undefined,
      'pet-down': 'fail',
      'pet-ok': 1,
    });

    const result = await processWaitlistInvites(deps, petsClient, logger);

    expect(result.invitedCount).toBe(1);
    expect(invitedIds()).toEqual(['pet-ok-entry-1']);
    expect(sink.events.map(e => e.message)).toContain(
      'waitlist invite skipped, pet cap lookup failed'
    );
  });

  it('does nothing when there is nothing to expire and nobody waiting', async () => {
    const world: World = { entries: [], openApplications: {} };
    const { deps, petsClient, logger, invitedIds } = setup(world, {});

    expect(await processWaitlistInvites(deps, petsClient, logger)).toEqual({
      expiredCount: 0,
      invitedCount: 0,
    });
    expect(invitedIds()).toEqual([]);
  });

  it.each([
    ['adopted', { status: PetsV1.PetStatus.PET_STATUS_ADOPTED }],
    ['not available', { status: PetsV1.PetStatus.PET_STATUS_NOT_AVAILABLE }],
    ['deceased', { status: PetsV1.PetStatus.PET_STATUS_DECEASED }],
    ['archived', { status: PetsV1.PetStatus.PET_STATUS_AVAILABLE, archived: true }],
  ])('closes the waitlist of a pet that is %s instead of inviting', async (_label, pet) => {
    const world: World = {
      entries: [entry('pet-1', 1, { status: 'invited' }), entry('pet-1', 2), entry('pet-1', 3)],
      openApplications: { 'pet-1': 0 },
    };
    const { deps, petsClient, logger, invitedIds, audits } = setup(
      world,
      { 'pet-1': 3 },
      { 'pet-1': pet }
    );

    const result = await processWaitlistInvites(deps, petsClient, logger);

    expect(result).toEqual({ expiredCount: 3, invitedCount: 0 });
    expect(world.entries.map(e => e.status)).toEqual(['expired', 'expired', 'expired']);
    expect(invitedIds()).toEqual([]);
    expect(
      audits()
        .filter(a => a.aggregateType === 'application_waitlist_entry')
        .map(a => [a.aggregateId, a.action])
    ).toEqual([
      ['pet-1-entry-1', 'expire'],
      ['pet-1-entry-2', 'expire'],
      ['pet-1-entry-3', 'expire'],
    ]);
  });
});
