// Real-Postgres coverage for the per-pet application cap (#1915, #1916).
//
// handlers.test.ts proves the cap logic against a scripted pool, which cannot show that two
// concurrent submissions are serialised by the advisory lock, or that the open-status SQL
// really frees a slot. These tests run the real handlers against a migrated schema.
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
const testLogger = createLogger({ serviceName: 'test', fields: LOG_FIELDS, sink: memorySink() });

const petsWithCap = (cap: number) =>
  ({
    getPet: vi.fn().mockResolvedValue({ pet: { rescueId: RESCUE_ID, maxOpenApplications: cap } }),
  }) as unknown as PetsClient;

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

describe.skipIf(!process.env.DATABASE_URL)('application cap (real Postgres)', () => {
  // One migrated schema for the file: creating and migrating it per test took
  // most of each test's 10 s timeout and overran it on loaded CI runners.
  // Each test starts from empty tables so no earlier pet or waitlist row is in play.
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

  it('lets exactly one of two concurrent submissions through when one slot is left', async () => {
    const { pool } = db;
    const petsClient = petsWithCap(2);
    const startDraft = makeStartDraft(petsClient);
    const submitDraft = makeSubmitDraft(petsClient);
    const petId = randomUUID();

    // Cap 2, one slot already taken: two drafts started while a slot is free.
    const first = await draftFor(startDraft, deps, petId);
    await submitDraft(deps, first.adopter, {
      applicationId: first.applicationId,
      expectedVersion: first.version,
    });
    const a = await draftFor(startDraft, deps, petId);
    const b = await draftFor(startDraft, deps, petId);

    const results = await Promise.allSettled(
      [a, b].map(d =>
        submitDraft(deps, d.adopter, {
          applicationId: d.applicationId,
          expectedVersion: d.version,
        })
      )
    );

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find(r => r.status === 'rejected');
    expect(refused).toMatchObject({ reason: { code: 'FAILED_PRECONDITION' } });
    const { rows } = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM applications WHERE pet_id = $1 AND status = 'submitted'`,
      [petId]
    );
    expect(rows[0].count).toBe(2);
  });

  it('frees a slot when an open application is withdrawn', async () => {
    const petsClient = petsWithCap(1);
    const startDraft = makeStartDraft(petsClient);
    const submitDraft = makeSubmitDraft(petsClient);
    const petId = randomUUID();

    const first = await draftFor(startDraft, deps, petId);
    await submitDraft(deps, first.adopter, {
      applicationId: first.applicationId,
      expectedVersion: first.version,
    });
    const second = await draftFor(startDraft, deps, petId).catch(() => undefined);
    expect(second).toBeUndefined(); // StartDraft is refused at the cap

    await withdraw(deps, first.adopter, { applicationId: first.applicationId });

    const retry = await draftFor(startDraft, deps, petId);
    const submitted = await submitDraft(deps, retry.adopter, {
      applicationId: retry.applicationId,
      expectedVersion: retry.version,
    });
    expect(submitted.application?.applicationId).toBe(retry.applicationId);
  });

  it('reserves a slot for the adopter holding an open invite and marks their entry converted', async () => {
    const { pool } = db;
    const petsClient = petsWithCap(1);
    const startDraft = makeStartDraft(petsClient);
    const submitDraft = makeSubmitDraft(petsClient);
    const waitlist = makeWaitlistHandlers(petsClient, testLogger);
    const petId = randomUUID();

    // The invitee drafted before the pet filled up; another adopter then took the slot.
    const invitee = await draftFor(startDraft, deps, petId);
    const holder = await draftFor(startDraft, deps, petId);
    await submitDraft(deps, holder.adopter, {
      applicationId: holder.applicationId,
      expectedVersion: holder.version,
    });
    const joined = await waitlist.joinWaitlist(deps, invitee.adopter, { petId });
    expect(joined.position).toBe(1);

    // The holder withdraws and the invite flow (#1918, simulated here) reserves the slot.
    await withdraw(deps, holder.adopter, { applicationId: holder.applicationId });
    await pool.query(
      `UPDATE application_waitlist_entries
          SET status = 'invited', invited_at = now(), invite_expires_at = now() + interval '48 hours'
        WHERE entry_id = $1`,
      [joined.entry?.entryId]
    );

    // A stranger is refused while the invite holds the slot; the invitee is not.
    const stranger = await draftFor(startDraft, deps, petId).catch(() => undefined);
    expect(stranger).toBeUndefined();
    await submitDraft(deps, invitee.adopter, {
      applicationId: invitee.applicationId,
      expectedVersion: invitee.version,
    });

    const { rows } = await pool.query<{ status: string }>(
      `SELECT status FROM application_waitlist_entries WHERE entry_id = $1`,
      [joined.entry?.entryId]
    );
    expect(rows[0].status).toBe('converted');
  });

  it('allows only one active waitlist entry per adopter per pet', async () => {
    const petsClient = petsWithCap(1);
    const waitlist = makeWaitlistHandlers(petsClient, testLogger);
    const petId = randomUUID();
    const holder = await draftFor(makeStartDraft(petsClient), deps, petId);
    await makeSubmitDraft(petsClient)(deps, holder.adopter, {
      applicationId: holder.applicationId,
      expectedVersion: holder.version,
    });
    const adopter = makeAdopter();

    const [one, two] = await Promise.all([
      waitlist.joinWaitlist(deps, adopter, { petId }),
      waitlist.joinWaitlist(deps, adopter, { petId }),
    ]);

    expect(two.entry?.entryId).toBe(one.entry?.entryId);
    await waitlist.leaveWaitlist(deps, adopter, { petId });
    const mine = await waitlist.getMyWaitlistPosition(deps, adopter, { petId });
    expect(mine.position).toBe(0);
  });
});
