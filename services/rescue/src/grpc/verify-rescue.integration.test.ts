// Real-Postgres coverage for verifyRescue.
//
// handlers.test.ts runs verifyRescue against a mocked pool, which can't see
// how Postgres types the UPDATE's parameters: the same status parameter is
// written to the rescue_status enum column and compared with text literals in
// the CASE arms, and Postgres rejects the statement outright (42P08) unless
// the parameter has one explicit type. Only a real database proves the
// statement runs.
//
// It also covers createRescue's duplicate handling: handlers.test.ts fakes the
// unique violation, so only a real database proves the constraint names
// Postgres gives migration 001's UNIQUE columns map to ALREADY_EXISTS naming
// the field. And it covers the staff-seat plan limit, whose counting SQL a
// mocked pool cannot check. Every integration suite here shares one exact
// `rescue` schema, so two files collide when Vitest runs them in parallel: a file that finds the
// schema taken waits for the other to drop it (see test-support/exclusive-test-database.ts).
// Each test starts with no rescues (nor anything that references one) and an
// empty outbox.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see
// docs/testing.md for how to run these locally and in CI.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Permission, UserId } from '@adopt-dont-shop/lib.types';
import { RescueV1, type CreateRescueRequest } from '@adopt-dont-shop/proto';
import { makeNatsDouble, testPrincipal, type TestDatabase } from '@adopt-dont-shop/test-utils';

import { createExclusiveTestDatabase } from '../test-support/exclusive-test-database.js';

import { createRescue, inviteStaff, verifyRescue, type HandlerDeps } from './handlers.js';
import { acceptInvitation } from './staff-foster-handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const DB_OPTIONS = {
  schemaPrefix: 'rescue',
  exactSchemaName: true,
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

// Creating the schema and running every migration is most of the cost of a
// test here, so it happens once for the file rather than once per test: per
// test, it pushed the slower tests past Vitest's 10 s timeout on a loaded CI
// runner. Vitest skips these hooks when every suite below is skipped. The
// hooks share the 10 s default of the tests, so they get room to migrate.
const SETUP_TIMEOUT_MS = 120_000;
let db: TestDatabase;

beforeAll(async () => {
  db = await createExclusiveTestDatabase(DB_OPTIONS);
}, SETUP_TIMEOUT_MS);

afterAll(async () => {
  await db?.drop();
}, SETUP_TIMEOUT_MS);

beforeEach(async () => {
  await db.pool.query('TRUNCATE rescue.rescues, rescue.event_outbox CASCADE');
});

const ADMIN = testPrincipal({
  // randomUUID() returns a plain string; UserId is a branded string with no
  // runtime representation, so a cast is the only way to construct one.
  userId: randomUUID() as UserId,
  roles: ['admin'],
  permissions: ['admin.security.manage' as Permission, 'rescues.create' as Permission],
});

const insertPendingRescue = async (pool: HandlerDeps['pool']): Promise<string> => {
  const rescueId = randomUUID();
  await pool.query(
    `INSERT INTO rescue.rescues (rescue_id, name, email, address, city, zip_code, contact_person)
     VALUES ($1, $2, $3, '1 High St', 'London', 'SW1A 1AA', 'Alex')`,
    [rescueId, `Rescue ${rescueId}`, `${rescueId}@example.test`]
  );
  return rescueId;
};

describe.skipIf(!process.env.DATABASE_URL)('verifyRescue (real Postgres)', () => {
  it('verifies a pending rescue and stamps who verified it and how', async () => {
    const { pool } = db;
    const deps: HandlerDeps = { pool, nats: makeNatsDouble().connection };
    const rescueId = await insertPendingRescue(pool);

    const res = await verifyRescue(deps, ADMIN, {
      rescueId,
      toStatus: RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED,
      verificationSource: RescueV1.RescueVerificationSource.RESCUE_VERIFICATION_SOURCE_MANUAL,
    });

    expect(res.rescue?.status).toBe(RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED);
    const { rows } = await pool.query<{
      status: string;
      verified_by: string;
      verification_source: string;
      verified_at: Date | null;
    }>(
      `SELECT status, verified_by, verification_source, verified_at
         FROM rescue.rescues WHERE rescue_id = $1`,
      [rescueId]
    );
    expect(rows[0]).toMatchObject({
      status: 'verified',
      verified_by: ADMIN.userId,
      verification_source: 'manual',
    });
    expect(rows[0].verified_at).not.toBeNull();
  });

  it('rejects a pending rescue and records the reason', async () => {
    const { pool } = db;
    const deps: HandlerDeps = { pool, nats: makeNatsDouble().connection };
    const rescueId = await insertPendingRescue(pool);

    await verifyRescue(deps, ADMIN, {
      rescueId,
      toStatus: RescueV1.RescueStatus.RESCUE_STATUS_REJECTED,
      failureReason: 'charity number not found',
    });

    const { rows } = await pool.query<{
      status: string;
      verification_failure_reason: string;
      verified_at: Date | null;
    }>(
      `SELECT status, verification_failure_reason, verified_at
         FROM rescue.rescues WHERE rescue_id = $1`,
      [rescueId]
    );
    expect(rows[0]).toMatchObject({
      status: 'rejected',
      verification_failure_reason: 'charity number not found',
      verified_at: null,
    });
  });
});

const FIRST: CreateRescueRequest = {
  name: 'Pawsome',
  email: 'hi@pawsome.example',
  address: '1 High St',
  city: 'London',
  postcode: 'SW1A 1AA',
  contactPerson: 'Alex',
  companiesHouseNumber: '12345678',
  charityRegistrationNumber: '1234567',
};

const UNIQUE_SECOND: CreateRescueRequest = {
  ...FIRST,
  name: 'Other Rescue',
  email: 'hi@other.example',
  companiesHouseNumber: '87654321',
  charityRegistrationNumber: '7654321',
};

describe.skipIf(!process.env.DATABASE_URL)('createRescue duplicates (real Postgres)', () => {
  it.each([
    ['name', { name: FIRST.name }, /name/],
    ['email (case-insensitive)', { email: 'HI@PAWSOME.EXAMPLE' }, /email/],
    [
      'companies house number',
      { companiesHouseNumber: FIRST.companiesHouseNumber },
      /companies house number/,
    ],
    [
      'charity registration number',
      { charityRegistrationNumber: FIRST.charityRegistrationNumber },
      /charity registration number/,
    ],
  ])('answers ALREADY_EXISTS for a duplicate %s', async (_label, clash, field) => {
    const { pool } = db;
    const deps: HandlerDeps = { pool, nats: makeNatsDouble().connection };
    await createRescue(deps, ADMIN, FIRST);

    await expect(createRescue(deps, ADMIN, { ...UNIQUE_SECOND, ...clash })).rejects.toMatchObject({
      code: 'ALREADY_EXISTS',
      message: expect.stringMatching(field),
    });
  });
});

describe.skipIf(!process.env.DATABASE_URL)('plan limit on staff seats (real Postgres)', () => {
  const FREE_PLAN_STAFF_SEATS = 5;

  const addStaff = (pool: HandlerDeps['pool'], rescueId: string, count: number) =>
    Promise.all(
      Array.from({ length: count }, () =>
        pool.query(
          `INSERT INTO rescue.staff_members (staff_member_id, rescue_id, user_id, added_by)
           VALUES ($1, $2, $3, $3)`,
          [randomUUID(), rescueId, randomUUID()]
        )
      )
    );
  const invite = (deps: HandlerDeps, rescueId: string, email: string) =>
    inviteStaff(deps, ADMIN, {
      rescueId,
      email,
      role: RescueV1.StaffRole.STAFF_ROLE_STAFF,
    });
  const seatLimitReached = {
    code: 'FAILED_PRECONDITION',
    message: 'plan_limit_reached:staff_seats',
  };

  it('refuses an invitation for a full free rescue, then sends it once the rescue is on a paid plan', async () => {
    const { pool } = db;
    const deps: HandlerDeps = { pool, nats: makeNatsDouble().connection };
    const rescueId = await insertPendingRescue(pool);
    await addStaff(pool, rescueId, FREE_PLAN_STAFF_SEATS);

    await expect(invite(deps, rescueId, 'sixth@example.test')).rejects.toMatchObject(
      seatLimitReached
    );

    await pool.query(`UPDATE rescue.rescues SET plan = 'growth' WHERE rescue_id = $1`, [rescueId]);
    const sent = await invite(deps, rescueId, 'sixth@example.test');
    expect(sent.invitation?.email).toBe('sixth@example.test');
  });

  it('counts a pending invitation as a taken seat, but lets that invitation be re-sent', async () => {
    const { pool } = db;
    const deps: HandlerDeps = { pool, nats: makeNatsDouble().connection };
    const rescueId = await insertPendingRescue(pool);
    await addStaff(pool, rescueId, FREE_PLAN_STAFF_SEATS - 1);
    await invite(deps, rescueId, 'fifth@example.test');

    await expect(invite(deps, rescueId, 'sixth@example.test')).rejects.toMatchObject(
      seatLimitReached
    );
    const resent = await invite(deps, rescueId, 'fifth@example.test');
    expect(resent.invitation?.email).toBe('fifth@example.test');
  });

  it('refuses to accept an invitation once the seats have filled, and accepts while one is free', async () => {
    const { pool } = db;
    const deps: HandlerDeps = { pool, nats: makeNatsDouble().connection };
    const rescueId = await insertPendingRescue(pool);
    await addStaff(pool, rescueId, FREE_PLAN_STAFF_SEATS - 1);
    const { token } = await invite(deps, rescueId, 'fifth@example.test');

    await addStaff(pool, rescueId, 1);
    await expect(
      acceptInvitation(deps, null, { token, userId: randomUUID() })
    ).rejects.toMatchObject(seatLimitReached);

    await pool.query(
      `UPDATE rescue.staff_members SET deleted_at = now()
        WHERE staff_member_id = (
          SELECT staff_member_id FROM rescue.staff_members WHERE rescue_id = $1 LIMIT 1
        )`,
      [rescueId]
    );
    const userId = randomUUID();
    const accepted = await acceptInvitation(deps, null, { token, userId });
    expect(accepted.staffMember?.userId).toBe(userId);
  });

  it('refuses someone who is staff of another rescue until they have left it', async () => {
    const { pool } = db;
    const deps: HandlerDeps = { pool, nats: makeNatsDouble().connection };
    const currentRescueId = await insertPendingRescue(pool);
    const invitingRescueId = await insertPendingRescue(pool);
    const userId = randomUUID();
    const first = await invite(deps, currentRescueId, 'member@example.test');
    await acceptInvitation(deps, null, { token: first.token, userId });
    const second = await invite(deps, invitingRescueId, 'member@example.test');

    await expect(
      acceptInvitation(deps, null, { token: second.token, userId })
    ).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });

    const { rows } = await pool.query<{ rescue_id: string }>(
      `SELECT rescue_id FROM rescue.staff_members WHERE user_id = $1 AND deleted_at IS NULL`,
      [userId]
    );
    expect(rows).toEqual([{ rescue_id: currentRescueId }]);

    await pool.query(
      `UPDATE rescue.staff_members SET deleted_at = now() WHERE user_id = $1 AND rescue_id = $2`,
      [userId, currentRescueId]
    );
    const accepted = await acceptInvitation(deps, null, { token: second.token, userId });
    expect(accepted.staffMember?.rescueId).toBe(invitingRescueId);
  });
});
