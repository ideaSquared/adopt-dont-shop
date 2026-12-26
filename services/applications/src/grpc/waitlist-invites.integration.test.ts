// Real-Postgres coverage for inviting the next waitlisted adopter (#1918).
//
// waitlist-invites.test.ts proves the invite rules against a scripted database. These tests run
// the real handlers and job against a migrated schema, which is what shows that the per-pet
// advisory lock stops concurrent declines inviting one entry twice, and that the invite, expiry
// and hand-over SQL behave on real rows.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  APPLICATIONS_CREATE,
  APPLICATIONS_UPDATE,
  APPLICATIONS_VIEW,
  type UserId,
} from '@adopt-dont-shop/lib.types';
import { createLogger, memorySink } from '@adopt-dont-shop/observability';
import {
  createTestDatabase,
  makeNatsDouble,
  testPrincipal,
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';

import { processWaitlistInvites } from '../jobs/application-waitlist-invites.js';
import { LOG_FIELDS } from '../logger.js';

import type { HandlerDeps } from './adapter.js';
import { makeStartDraft, makeSubmitDraft } from './handlers.js';
import type { PetsClient } from './pets-client.js';
import { withdraw } from './review-handlers.js';
import { makeWaitlistHandlers } from './waitlist-handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

const RESCUE_ID = randomUUID();

// randomUUID() returns a plain string; UserId is a branded string with no runtime
// representation, so a cast is the only way to construct one.
const makeAdopter = () =>
  testPrincipal({
    userId: randomUUID() as UserId,
    roles: ['adopter'],
    permissions: [APPLICATIONS_CREATE, APPLICATIONS_UPDATE, APPLICATIONS_VIEW],
  });

// Only getPet is used; the cast is for the unused gRPC surface.
const petsWithCap = (cap: number) =>
  ({
    getPet: vi.fn().mockResolvedValue({ pet: { rescueId: RESCUE_ID, maxOpenApplications: cap } }),
  }) as unknown as PetsClient;

const slotFreedFor = (petsClient: PetsClient) => ({
  petsClient,
  logger: createLogger({ serviceName: 'test', fields: LOG_FIELDS, sink: memorySink() }),
});

const draftFor = async (
  startDraft: ReturnType<typeof makeStartDraft>,
  deps: HandlerDeps,
  petId: string
) => {
  const adopter = makeAdopter();
  const draft = await startDraft(deps, adopter, { adopterId: adopter.userId, petId });
  return {
    adopter,
    applicationId: draft.application?.applicationId ?? '',
    version: draft.application?.version ?? 0,
  };
};

const statusOf = async (pool: HandlerDeps['pool'], entryId: string | undefined) => {
  const { rows } = await pool.query<{ status: string }>(
    `SELECT status FROM application_waitlist_entries WHERE entry_id = $1`,
    [entryId]
  );
  return rows[0]?.status;
};

describe.skipIf(!process.env.DATABASE_URL)('waitlist invites (real Postgres)', () => {
  // One migrated schema for the file: creating and migrating it per test took
  // most of each test's 10 s timeout and overran it on loaded CI runners.
  // The invite job scans every pet, so each test starts from empty tables.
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
    await db.pool.query(
      'TRUNCATE applications, application_events, application_waitlist_entries, event_outbox CASCADE'
    );
  });

  it('declines -> invites the first waiter -> reserves the slot -> expires -> invites the next', async () => {
    const { pool } = db;
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool, nats: nats.connection };
    const petsClient = petsWithCap(1);
    const startDraft = makeStartDraft(petsClient);
    const submitDraft = makeSubmitDraft(petsClient);
    const waitlist = makeWaitlistHandlers(petsClient, slotFreedFor(petsClient).logger);
    const slotFreed = slotFreedFor(petsClient);
    const petId = randomUUID();

    // Both waiters drafted before the pet filled up; the holder then took the only slot.
    const first = await draftFor(startDraft, deps, petId);
    const second = await draftFor(startDraft, deps, petId);
    const holder = await draftFor(startDraft, deps, petId);
    await submitDraft(deps, holder.adopter, {
      applicationId: holder.applicationId,
      expectedVersion: holder.version,
    });
    const joinedFirst = await waitlist.joinWaitlist(deps, first.adopter, { petId });
    const joinedSecond = await waitlist.joinWaitlist(deps, second.adopter, { petId });

    // The holder withdraws: the first in line is invited, the second keeps waiting.
    await withdraw(deps, holder.adopter, { applicationId: holder.applicationId }, slotFreed);
    expect(await statusOf(pool, joinedFirst.entry?.entryId)).toBe('invited');
    expect(await statusOf(pool, joinedSecond.entry?.entryId)).toBe('waiting');
    const invites = nats.published.filter(c => c.subject === 'applications.waitlistInvited');
    expect(invites).toHaveLength(1);

    // The reserved slot is not up for grabs: a stranger is refused, the second waiter cannot
    // submit, the invitee can (and their entry is spent).
    const stranger = await draftFor(startDraft, deps, petId).catch(() => undefined);
    expect(stranger).toBeUndefined();
    await expect(
      submitDraft(deps, second.adopter, {
        applicationId: second.applicationId,
        expectedVersion: second.version,
      })
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });

    // The invitee lets the invite lapse instead; the job passes it to the second waiter.
    await pool.query(
      `UPDATE application_waitlist_entries SET invite_expires_at = now() - interval '1 minute'
        WHERE entry_id = $1`,
      [joinedFirst.entry?.entryId]
    );
    const result = await processWaitlistInvites(deps, petsClient, slotFreed.logger);

    expect(result).toEqual({ expiredCount: 1, invitedCount: 1 });
    expect(await statusOf(pool, joinedFirst.entry?.entryId)).toBe('expired');
    expect(await statusOf(pool, joinedSecond.entry?.entryId)).toBe('invited');
    await submitDraft(deps, second.adopter, {
      applicationId: second.applicationId,
      expectedVersion: second.version,
    });
    expect(await statusOf(pool, joinedSecond.entry?.entryId)).toBe('converted');
  });

  it('invites two different people, never the same one twice, when two applications are withdrawn at once', async () => {
    const { pool } = db;
    const petsClient = petsWithCap(2);
    const startDraft = makeStartDraft(petsClient);
    const submitDraft = makeSubmitDraft(petsClient);
    const waitlist = makeWaitlistHandlers(petsClient, slotFreedFor(petsClient).logger);
    const slotFreed = slotFreedFor(petsClient);
    const petId = randomUUID();

    const holders = await Promise.all([1, 2].map(() => draftFor(startDraft, deps, petId)));
    for (const h of holders) {
      await submitDraft(deps, h.adopter, {
        applicationId: h.applicationId,
        expectedVersion: h.version,
      });
    }
    const waiters = [makeAdopter(), makeAdopter(), makeAdopter()];
    for (const w of waiters) {
      await waitlist.joinWaitlist(deps, w, { petId });
    }

    await Promise.all(
      holders.map(h => withdraw(deps, h.adopter, { applicationId: h.applicationId }, slotFreed))
    );

    const { rows } = await pool.query<{ user_id: string; status: string }>(
      `SELECT user_id, status FROM application_waitlist_entries WHERE pet_id = $1
        ORDER BY created_at, entry_id`,
      [petId]
    );
    expect(rows.map(r => r.status)).toEqual(['invited', 'invited', 'waiting']);
    expect(rows.map(r => r.user_id)).toEqual(waiters.map(w => w.userId));
  });

  it('invites for a free slot with nobody invited yet when the job runs (missed hook)', async () => {
    const { pool } = db;
    const petsClient = petsWithCap(1);
    const startDraft = makeStartDraft(petsClient);
    const submitDraft = makeSubmitDraft(petsClient);
    const waitlist = makeWaitlistHandlers(petsClient, slotFreedFor(petsClient).logger);
    const petId = randomUUID();

    const holder = await draftFor(startDraft, deps, petId);
    await submitDraft(deps, holder.adopter, {
      applicationId: holder.applicationId,
      expectedVersion: holder.version,
    });
    const waiter = makeAdopter();
    const joined = await waitlist.joinWaitlist(deps, waiter, { petId });
    // Withdrawn without the invite wiring: the slot frees but nobody is told.
    await withdraw(deps, holder.adopter, { applicationId: holder.applicationId });
    expect(await statusOf(pool, joined.entry?.entryId)).toBe('waiting');

    const result = await processWaitlistInvites(deps, petsClient, slotFreedFor(petsClient).logger);

    expect(result).toEqual({ expiredCount: 0, invitedCount: 1 });
    expect(await statusOf(pool, joined.entry?.entryId)).toBe('invited');
  });
});
