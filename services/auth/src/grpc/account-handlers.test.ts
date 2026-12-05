import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import type { Permission, UserId } from '@adopt-dont-shop/lib.types';
import { AuthV1 } from '@adopt-dont-shop/proto';

import {
  changePassword,
  deleteUnverifiedRescueOwner,
  forgotPassword,
  provisionInvitedUser,
  redeemInvitation,
  register,
  registerRescueOwner,
  resendVerification,
  resetPassword,
  updateAccount,
  verifyEmail,
} from './account-handlers.js';
import { HandlerError, type HandlerDeps } from './handlers.js';

function userRowFixture(overrides: Record<string, unknown> = {}) {
  return {
    user_id: 'usr-1',
    email: 'a@example.com',
    password: '$2b$10$existing-hash',
    first_name: 'Alex',
    last_name: 'Jenkinson',
    email_verified: false,
    phone_verified: false,
    two_factor_enabled: false,
    status: 'pending_verification',
    user_type: 'adopter',
    profile_image_url: null,
    bio: null,
    timezone: 'UTC',
    language: 'en',
    country: 'GB',
    city: 'London',
    county: null,
    last_login_at: null,
    locked_until: null,
    login_attempts: 0,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

// Make client.query swallow BEGIN/COMMIT/ROLLBACK so the test only
// scripts returns for the "real" queries the handler issues.
function makeClientQuery(): { fn: ReturnType<typeof vi.fn>; script: (rows: unknown[]) => void } {
  const script: Array<{ rows: unknown[] }> = [];
  const fn = vi.fn().mockImplementation(async (sql: string) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [] };
    }
    return script.shift() ?? { rows: [] };
  });
  return { fn, script: rows => script.push({ rows }) };
}

function makeMocks() {
  const c = makeClientQuery();
  const client = {
    query: c.fn,
    release: vi.fn(),
  };
  const pool = { connect: vi.fn().mockResolvedValue(client), query: vi.fn() };
  pool.query.mockResolvedValue({ rows: [] });
  const natsPublish = vi.fn();
  // JetStream publish routes to the same spy so existing publish assertions
  // keep working; withTransaction now publishes via nats.jetstream().publish().
  const nats = { publish: natsPublish, jetstream: () => ({ publish: natsPublish }) };
  const passwordHasher = { compare: vi.fn(), hash: vi.fn() };
  const tokenIssuer = { mint: vi.fn(), verifyAccess: vi.fn(), verifyRefresh: vi.fn() };
  const deps: HandlerDeps = {
    pool: pool as unknown as Pool,
    nats: nats as unknown as NatsConnection,
    passwordHasher,
    tokenIssuer,
    encryptionKey: 'a'.repeat(64),
  };
  return {
    deps,
    poolMock: pool,
    clientMock: client,
    clientScript: c.script,
    hasherMock: passwordHasher,
    issuerMock: tokenIssuer,
    natsMock: nats,
  };
}

// Filter out BEGIN/COMMIT/ROLLBACK calls so test assertions about the
// "first real query" aren't off-by-one.
function realQueries(mock: { mock: { calls: unknown[][] } }): unknown[][] {
  return mock.mock.calls.filter(c => {
    const sql = String(c[0]);
    return sql !== 'BEGIN' && sql !== 'COMMIT' && sql !== 'ROLLBACK';
  });
}

const PRINCIPAL: Principal = {
  userId: 'usr-1' as UserId,
  roles: ['adopter'],
  permissions: ['notifications.read' as Permission],
};

const WEAK_PASSWORD = 'longbutweakpassword';

const expectNothingWritten = (mocks: ReturnType<typeof makeMocks>): void => {
  expect(mocks.hasherMock.hash).not.toHaveBeenCalled();
  expect(mocks.poolMock.query).not.toHaveBeenCalled();
  expect(mocks.poolMock.connect).not.toHaveBeenCalled();
  expect(mocks.clientMock.query).not.toHaveBeenCalled();
};

const expectStrongPasswordRejection = async (attempt: Promise<unknown>): Promise<void> => {
  const error: unknown = await attempt.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(error).toMatchObject({ code: 'INVALID_ARGUMENT' });
  const message = error instanceof Error ? error.message : '';
  expect(message).toMatch(/password/i);
  expect(message).not.toContain(WEAK_PASSWORD);
};

const REGISTER_REQ = {
  email: 'new@example.com',
  password: 'DevPassword123!',
  firstName: 'Jo',
  lastName: 'Bloggs',
  termsAccepted: true,
  privacyPolicyAccepted: true,
} as Parameters<typeof register>[2];

describe('register', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => vi.resetAllMocks());

  it('rejects when email is invalid', async () => {
    await expect(
      register(mocks.deps, null, { ...REGISTER_REQ, email: 'nope' })
    ).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('rejects when password is too short', async () => {
    await expect(
      register(mocks.deps, null, { ...REGISTER_REQ, password: 'short' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a long but weak password and writes nothing', async () => {
    await expectStrongPasswordRejection(
      register(mocks.deps, null, { ...REGISTER_REQ, password: WEAK_PASSWORD })
    );
    expectNothingWritten(mocks);
  });

  it('rejects when terms / privacy not accepted', async () => {
    await expect(
      register(mocks.deps, null, { ...REGISTER_REQ, termsAccepted: false })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(
      register(mocks.deps, null, { ...REGISTER_REQ, privacyPolicyAccepted: false })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('does NOT leak that an email is already registered (enumeration-safe)', async () => {
    // Existing-email pre-check returns a row.
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });

    const res = await register(mocks.deps, null, REGISTER_REQ);

    // Uniform response — no error, no tokens, no user. Identical to a fresh
    // signup, so the caller can't tell the email exists.
    expect(res).toEqual({ permissions: [] });
    // Still hashes (uniform timing) but never inserts or mints tokens.
    expect(mocks.hasherMock.hash).toHaveBeenCalled();
    expect(realQueries(mocks.clientMock.query)).toEqual([]);
    expect(mocks.issuerMock.mint).not.toHaveBeenCalled();
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('creates a pending-verification user, publishes, and issues NO tokens', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] }); // uniqueness check — free
    mocks.hasherMock.hash.mockResolvedValueOnce('$2b$12$new-hash');
    const created = userRowFixture({ user_id: 'usr-new', email: 'new@example.com' });
    mocks.clientScript([created]); // INSERT

    const res = await register(mocks.deps, null, REGISTER_REQ);

    // Verification-first: uniform response, no tokens, no auto-login.
    expect(res).toEqual({ permissions: [] });
    expect(mocks.issuerMock.mint).not.toHaveBeenCalled();

    expect(mocks.hasherMock.hash).toHaveBeenCalledWith('DevPassword123!');
    const insertCall = realQueries(mocks.clientMock.query)[0];
    expect(insertCall[0]).toContain('INSERT INTO auth.users');
    expect(insertCall[0]).toContain("'pending_verification'");
    expect(insertCall[1]).toContain('$2b$12$new-hash');
    // Publishes the verification event so the email is sent.
    expect(mocks.natsMock.publish).toHaveBeenCalled();
  });

  it('returns the uniform response on a unique-violation race (no leak)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] }); // pre-check: free
    // INSERT races a concurrent register → Postgres unique violation.
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      throw Object.assign(new Error('duplicate key'), { code: '23505' });
    });

    const res = await register(mocks.deps, null, REGISTER_REQ);
    expect(res).toEqual({ permissions: [] });
  });
});

describe('provisionInvitedUser', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => vi.resetAllMocks());

  const PROVISION_REQ = {
    email: 'invitee@example.com',
    password: 'DevPassword123!',
    firstName: 'Jo',
    lastName: 'Bloggs',
  } as Parameters<typeof provisionInvitedUser>[2];

  it('rejects an invalid email', async () => {
    await expect(
      provisionInvitedUser(mocks.deps, null, { ...PROVISION_REQ, email: 'nope' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a short password', async () => {
    await expect(
      provisionInvitedUser(mocks.deps, null, { ...PROVISION_REQ, password: 'short' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a long but weak password and writes nothing', async () => {
    await expectStrongPasswordRejection(
      provisionInvitedUser(mocks.deps, null, { ...PROVISION_REQ, password: WEAK_PASSWORD })
    );
    expectNothingWritten(mocks);
  });

  it('rejects missing names', async () => {
    await expect(
      provisionInvitedUser(mocks.deps, null, { ...PROVISION_REQ, firstName: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('attaches an existing account without creating a new row', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [userRowFixture({ user_id: 'usr-existing', email: 'invitee@example.com' })],
    });

    const res = await provisionInvitedUser(mocks.deps, null, PROVISION_REQ);

    expect(res.created).toBe(false);
    expect(res.user?.userId).toBe('usr-existing');
    // No INSERT — the transaction client was never used.
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
    expect(mocks.hasherMock.hash).not.toHaveBeenCalled();
  });

  it('creates a verified active rescue_staff user for a new email', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] }); // no existing
    mocks.hasherMock.hash.mockResolvedValue('$2b$10$hashed');
    mocks.clientScript([
      userRowFixture({
        user_id: 'usr-new',
        email: 'invitee@example.com',
        email_verified: true,
        status: 'active',
        user_type: 'rescue_staff',
      }),
    ]);

    const res = await provisionInvitedUser(mocks.deps, null, PROVISION_REQ);

    expect(res.created).toBe(true);
    expect(res.user?.userId).toBe('usr-new');
    expect(res.user?.emailVerified).toBe(true);
    const insertSql = String(realQueries(mocks.clientMock.query)[0][0]);
    expect(insertSql).toContain('INSERT INTO auth.users');
    expect(mocks.natsMock.publish).toHaveBeenCalled();
  });

  it('creates the account as rescue_staff when the invitation names no role', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    mocks.hasherMock.hash.mockResolvedValue('$2b$10$hashed');
    mocks.clientScript([userRowFixture({ user_type: 'rescue_staff' })]);

    await provisionInvitedUser(mocks.deps, null, PROVISION_REQ);

    const [, params] = realQueries(mocks.clientMock.query)[0];
    expect(params).toContain('rescue_staff');
    expect(params).not.toContain('rescue_volunteer');
  });

  it('creates the account as rescue_volunteer when invited as a volunteer', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    mocks.hasherMock.hash.mockResolvedValue('$2b$10$hashed');
    mocks.clientScript([userRowFixture({ user_id: 'usr-vol', user_type: 'rescue_volunteer' })]);

    const res = await provisionInvitedUser(mocks.deps, null, {
      ...PROVISION_REQ,
      role: AuthV1.UserRole.USER_ROLE_RESCUE_VOLUNTEER,
    });

    expect(res.user?.userType).toBe(AuthV1.UserRole.USER_ROLE_RESCUE_VOLUNTEER);
    const [, params] = realQueries(mocks.clientMock.query)[0];
    expect(params).toContain('rescue_volunteer');
  });

  it('refuses to provision a non-rescue role from an invitation and writes nothing', async () => {
    await expect(
      provisionInvitedUser(mocks.deps, null, {
        ...PROVISION_REQ,
        role: AuthV1.UserRole.USER_ROLE_ADMIN,
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('attaches the raced row on a unique-violation', async () => {
    // No existing on the first check, INSERT races a 23505, then the
    // re-select finds the row the concurrent caller created.
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [userRowFixture({ user_id: 'usr-raced' })] });
    mocks.hasherMock.hash.mockResolvedValue('$2b$10$hashed');
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      throw Object.assign(new Error('duplicate key'), { code: '23505' });
    });

    const res = await provisionInvitedUser(mocks.deps, null, PROVISION_REQ);

    expect(res.created).toBe(false);
    expect(res.user?.userId).toBe('usr-raced');
  });
});

describe('registerRescueOwner', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => vi.resetAllMocks());

  const OWNER_REQ = {
    email: 'owner@example.com',
    password: 'Hunter22!',
    firstName: 'Rae',
    lastName: 'Scue',
  } as Parameters<typeof registerRescueOwner>[2];

  it('rejects an invalid email, a short password and missing names', async () => {
    await expect(
      registerRescueOwner(mocks.deps, null, { ...OWNER_REQ, email: 'nope' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(
      registerRescueOwner(mocks.deps, null, { ...OWNER_REQ, password: 'short' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(
      registerRescueOwner(mocks.deps, null, { ...OWNER_REQ, lastName: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a long but weak password and writes nothing', async () => {
    await expectStrongPasswordRejection(
      registerRescueOwner(mocks.deps, null, { ...OWNER_REQ, password: WEAK_PASSWORD })
    );
    expectNothingWritten(mocks);
  });

  it('answers an already-registered email like a fresh sign-up: no user, no error, no account created', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ user_id: 'usr-existing' }] });
    mocks.hasherMock.hash.mockResolvedValue('$2b$10$hashed');

    const res = await registerRescueOwner(mocks.deps, null, OWNER_REQ);

    expect(res.user).toBeUndefined();
    expect(
      realQueries(mocks.clientMock.query).some(([sql]) =>
        String(sql).includes('INSERT INTO auth.users')
      )
    ).toBe(false);
  });

  it('tells the existing account holder that someone tried to register a rescue with their email', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ user_id: 'usr-existing' }] });
    mocks.hasherMock.hash.mockResolvedValue('$2b$10$hashed');

    await registerRescueOwner(mocks.deps, null, OWNER_REQ);

    expect(mocks.natsMock.publish).toHaveBeenCalledTimes(1);
    const [subject, data] = mocks.natsMock.publish.mock.calls[0];
    expect(subject).toBe('auth.rescueRegistrationAttempted');
    const event = JSON.parse(new TextDecoder().decode(data as Uint8Array)) as {
      payload: { userId: string };
    };
    expect(event.payload.userId).toBe('usr-existing');
  });

  it('resumes a still-unverified rescue_staff account instead of a dead-end neutral response (ADS-1474)', async () => {
    const orphan = userRowFixture({
      user_id: 'usr-orphan',
      email: 'owner@example.com',
      user_type: 'rescue_staff',
      status: 'pending_verification',
      email_verified: false,
    });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [orphan] });
    mocks.hasherMock.hash.mockResolvedValue('$2b$10$hashed');

    const res = await registerRescueOwner(mocks.deps, null, OWNER_REQ);

    expect(res.user?.userId).toBe('usr-orphan');
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
    expect(
      realQueries(mocks.clientMock.query).some(([sql]) =>
        String(sql).includes('INSERT INTO auth.users')
      )
    ).toBe(false);
  });

  it('does not resume an existing account that is verified, active, or not a rescue owner', async () => {
    const verifiedOwner = userRowFixture({
      user_id: 'usr-verified',
      email: 'owner@example.com',
      user_type: 'rescue_staff',
      status: 'active',
      email_verified: true,
    });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [verifiedOwner] });
    mocks.hasherMock.hash.mockResolvedValue('$2b$10$hashed');

    const res = await registerRescueOwner(mocks.deps, null, OWNER_REQ);

    expect(res.user).toBeUndefined();
    expect(mocks.natsMock.publish).toHaveBeenCalledTimes(1);
    const [subject] = mocks.natsMock.publish.mock.calls[0];
    expect(subject).toBe('auth.rescueRegistrationAttempted');
  });

  it('creates an unverified rescue_staff user and mails a verification token', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    mocks.hasherMock.hash.mockResolvedValue('$2b$10$hashed');
    mocks.clientScript([
      userRowFixture({
        user_id: 'usr-owner',
        email: 'owner@example.com',
        user_type: 'rescue_staff',
      }),
    ]);

    const res = await registerRescueOwner(mocks.deps, null, OWNER_REQ);

    expect(res.user?.userId).toBe('usr-owner');
    expect(res.user?.emailVerified).toBe(false);
    const [insertSql] = realQueries(mocks.clientMock.query)[0];
    expect(String(insertSql)).toContain("'pending_verification', 'rescue_staff', false");
    expect(mocks.natsMock.publish).toHaveBeenCalled();
  });

  it('notifies the winning account holder when a unique-violation race loses', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ user_id: 'usr-winner' }] });
    mocks.hasherMock.hash.mockResolvedValue('$2b$10$hashed');
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (String(sql).includes('INSERT INTO auth.users')) {
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      }
      return { rows: [] };
    });

    await registerRescueOwner(mocks.deps, null, OWNER_REQ);

    const [subject, data] = mocks.natsMock.publish.mock.calls[0];
    expect(subject).toBe('auth.rescueRegistrationAttempted');
    const event = JSON.parse(new TextDecoder().decode(data as Uint8Array)) as {
      payload: { userId: string };
    };
    expect(event.payload.userId).toBe('usr-winner');
  });

  it('answers a unique-violation race like an already-registered email', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    mocks.hasherMock.hash.mockResolvedValue('$2b$10$hashed');
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      throw Object.assign(new Error('duplicate key'), { code: '23505' });
    });

    const res = await registerRescueOwner(mocks.deps, null, OWNER_REQ);

    expect(res.user).toBeUndefined();
  });
});

describe('deleteUnverifiedRescueOwner', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => vi.resetAllMocks());

  const DELETE_REQ = {
    userId: 'usr-owner',
    email: 'owner@example.com',
  } as Parameters<typeof deleteUnverifiedRescueOwner>[2];

  it('rejects a missing user_id or email', async () => {
    await expect(
      deleteUnverifiedRescueOwner(mocks.deps, null, { ...DELETE_REQ, userId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(
      deleteUnverifiedRescueOwner(mocks.deps, null, { ...DELETE_REQ, email: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('deletes a still-unverified rescue owner and publishes an audit event', async () => {
    mocks.clientScript([{ user_id: 'usr-owner' }]);

    const res = await deleteUnverifiedRescueOwner(mocks.deps, null, DELETE_REQ);

    expect(res.deleted).toBe(true);
    const [deleteSql, params] = realQueries(mocks.clientMock.query)[0];
    expect(String(deleteSql)).toContain('DELETE FROM auth.users');
    expect(String(deleteSql)).toContain("status = 'pending_verification'");
    expect(String(deleteSql)).toContain("user_type = 'rescue_staff'");
    expect(params).toEqual(['usr-owner', 'owner@example.com']);
    expect(mocks.natsMock.publish).toHaveBeenCalledTimes(1);
    const [subject] = mocks.natsMock.publish.mock.calls[0];
    expect(subject).toBe('auth.actionTaken');
  });

  it('is a no-op and publishes nothing when the row no longer matches (already verified, moved on, or gone)', async () => {
    mocks.clientScript([]);

    const res = await deleteUnverifiedRescueOwner(mocks.deps, null, DELETE_REQ);

    expect(res.deleted).toBe(false);
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });
});

describe('verifyEmail', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => vi.resetAllMocks());

  it('rejects when token is missing', async () => {
    await expect(verifyEmail(mocks.deps, null, { verificationToken: '' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('flips email_verified + status when the token matches', async () => {
    const updated = userRowFixture({ email_verified: true, status: 'active' });
    mocks.clientScript([updated]);
    const res = await verifyEmail(mocks.deps, null, { verificationToken: 'abc' });
    expect(res.user?.emailVerified).toBe(true);
    const queries = realQueries(mocks.clientMock.query);
    const sql = queries[0][0] as string;
    expect(sql).toContain('verification_token_hash = $1');
  });

  it('hashes the verification token before DB lookup — raw token never reaches the query', async () => {
    const rawToken = 'raw-verification-token';
    mocks.clientScript([userRowFixture({ email_verified: true, status: 'active' })]);
    await verifyEmail(mocks.deps, null, { verificationToken: rawToken });
    const queries = realQueries(mocks.clientMock.query);
    const params = queries[0][1] as unknown[];
    expect(params[0]).not.toBe(rawToken);
    expect(params[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('throws INVALID_ARGUMENT for an unknown/expired token', async () => {
    mocks.clientScript([]);
    await expect(
      verifyEmail(mocks.deps, null, { verificationToken: 'expired' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('only activates accounts still pending verification, never suspended or deactivated ones', async () => {
    // The DB matches no row for a suspended/deactivated owner of the token.
    mocks.clientScript([]);
    await expect(
      verifyEmail(mocks.deps, null, { verificationToken: 'suspended-users-token' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });

    const sql = realQueries(mocks.clientMock.query)[0][0] as string;
    expect(sql).toContain("status IN ('pending_verification', 'active')");
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });
});

describe('resendVerification', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => vi.resetAllMocks());

  it('always returns ok (does not leak existence)', async () => {
    mocks.clientScript([]);
    const res = await resendVerification(mocks.deps, null, { email: 'whoever@example.com' });
    expect(res.ok).toBe(true);
  });

  it('issues no token for accounts that are not pending verification, with the same response', async () => {
    mocks.clientScript([]); // suspended/deactivated owner: no row matches
    const res = await resendVerification(mocks.deps, null, { email: 'suspended@example.com' });
    expect(res.ok).toBe(true);

    const sql = realQueries(mocks.clientMock.query)[0][0] as string;
    expect(sql).toContain("status IN ('pending_verification', 'active')");
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });
});

// A one-row stand-in for auth.users: applies the status list the handler's
// UPDATE ... WHERE clause asks for, so the tests describe which accounts the
// handlers act on rather than the exact SQL text.
function userTableFor(status: string) {
  const allowedStatuses = (sql: string): string[] => {
    const list = /status IN \(([^)]*)\)/.exec(sql)?.[1];
    if (list) {
      return [...list.matchAll(/'(\w+)'/g)].map(m => m[1]);
    }
    const single = /(?:AND|WHERE) status = '(\w+)'/.exec(sql)?.[1];
    return single ? [single] : [];
  };
  return async (sql: string): Promise<{ rows: unknown[] }> => {
    if (!sql.includes('UPDATE auth.users')) {
      return { rows: [] };
    }
    return allowedStatuses(sql).includes(status)
      ? { rows: [userRowFixture({ status })] }
      : { rows: [] };
  };
}

// Admin reactivation (admin-handlers) and suspension expiry (suspension-expiry)
// both put an unverified user back to 'active' without touching email_verified.
const RECOVERY_PATHS = ['admin reactivation', 'suspension expiry'] as const;

describe('verification for unverified users restored by recovery paths', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => vi.resetAllMocks());

  it.each(RECOVERY_PATHS)('accepts a valid verification token after %s', async () => {
    mocks.clientMock.query.mockImplementation(userTableFor('active'));
    await verifyEmail(mocks.deps, null, { verificationToken: 'tok' });
    expect(mocks.natsMock.publish).toHaveBeenCalled();
  });

  it.each(RECOVERY_PATHS)('issues a replacement verification token after %s', async () => {
    mocks.clientMock.query.mockImplementation(userTableFor('active'));
    await resendVerification(mocks.deps, null, { email: 'a@example.com' });
    expect(mocks.natsMock.publish).toHaveBeenCalled();
  });

  it.each(['suspended', 'deactivated'])(
    'still neither verifies nor re-tokens a %s account',
    async status => {
      mocks.clientMock.query.mockImplementation(userTableFor(status));
      await expect(
        verifyEmail(mocks.deps, null, { verificationToken: 'tok' })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      await resendVerification(mocks.deps, null, { email: 'a@example.com' });
      expect(mocks.natsMock.publish).not.toHaveBeenCalled();
    }
  );
});

describe('forgotPassword', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => vi.resetAllMocks());

  it('always returns ok', async () => {
    mocks.clientScript([]);
    const res = await forgotPassword(mocks.deps, null, { email: 'whoever@example.com' });
    expect(res.ok).toBe(true);
  });

  it('mints a reset token + publishes when the email matches', async () => {
    const u = userRowFixture();
    mocks.clientScript([u]);
    const res = await forgotPassword(mocks.deps, null, { email: 'a@example.com' });
    expect(res.ok).toBe(true);
    const queries = realQueries(mocks.clientMock.query);
    const sql = queries[0][0] as string;
    expect(sql).toContain('SET reset_token_hash');
  });

  it('tells the reset email which kind of user asked, so the link opens the app they use', async () => {
    mocks.clientScript([userRowFixture({ user_type: 'rescue_staff' })]);

    await forgotPassword(mocks.deps, null, { email: 'a@example.com' });

    expect(mocks.natsMock.publish).toHaveBeenCalledTimes(1);
    const [subject, data] = mocks.natsMock.publish.mock.calls[0];
    expect(subject).toBe('auth.passwordResetRequested');
    const event = JSON.parse(new TextDecoder().decode(data as Uint8Array)) as {
      payload: { userId: string; userType: string };
    };
    expect(event.payload).toMatchObject({ userId: 'usr-1', userType: 'rescue_staff' });
  });

  it('publishes nothing for an unknown email', async () => {
    mocks.clientScript([]);

    await forgotPassword(mocks.deps, null, { email: 'nobody@example.com' });

    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('stores only the hash of the reset token — raw token never written to DB', async () => {
    mocks.clientScript([userRowFixture()]);
    await forgotPassword(mocks.deps, null, { email: 'a@example.com' });
    const queries = realQueries(mocks.clientMock.query);
    const params = queries[0][1] as unknown[];
    expect(params[0]).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('resetPassword', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => vi.resetAllMocks());

  it('rejects short passwords', async () => {
    await expect(
      resetPassword(mocks.deps, null, { resetToken: 'tok', newPassword: 'short' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a long but weak password and writes nothing', async () => {
    await expectStrongPasswordRejection(
      resetPassword(mocks.deps, null, { resetToken: 'tok', newPassword: WEAK_PASSWORD })
    );
    expectNothingWritten(mocks);
  });

  it('rejects when token does not match', async () => {
    mocks.hasherMock.hash.mockResolvedValueOnce('hash');
    mocks.clientScript([]);
    await expect(
      resetPassword(mocks.deps, null, { resetToken: 'bad', newPassword: 'DevPassword123!' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('clears locked_until + login_attempts on success', async () => {
    mocks.hasherMock.hash.mockResolvedValueOnce('hash');
    mocks.clientScript([userRowFixture()]);
    const res = await resetPassword(mocks.deps, null, {
      resetToken: 'tok',
      newPassword: 'DevPassword123!',
    });
    expect(res.ok).toBe(true);
    const sql = realQueries(mocks.clientMock.query)[0][0] as string;
    expect(sql).toContain('locked_until = NULL');
    expect(sql).toContain('login_attempts = 0');
    // Stamps the access-token revocation watermark.
    expect(sql).toContain('tokens_valid_from = now()');
  });

  it('hashes the reset token before DB lookup — raw token never reaches the query', async () => {
    const rawToken = 'raw-reset-token';
    mocks.hasherMock.hash.mockResolvedValueOnce('hash');
    mocks.clientScript([userRowFixture()]);
    await resetPassword(mocks.deps, null, { resetToken: rawToken, newPassword: 'DevPassword123!' });
    const queries = realQueries(mocks.clientMock.query);
    const params = queries[0][1] as unknown[];
    // $2 is the token parameter in the WHERE clause
    expect(params[1]).not.toBe(rawToken);
    expect(params[1]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("revokes all of the user's refresh tokens (sessions) on reset", async () => {
    mocks.hasherMock.hash.mockResolvedValueOnce('hash');
    mocks.clientScript([userRowFixture()]);
    await resetPassword(mocks.deps, null, { resetToken: 'tok', newPassword: 'DevPassword123!' });
    const revoke = realQueries(mocks.clientMock.query).find(
      q => /auth\.refresh_tokens/.test(String(q[0])) && /is_revoked = true/.test(String(q[0]))
    );
    expect(revoke).toBeDefined();
    expect(revoke?.[1]).toContain('usr-1');
  });

  it('preserves 2FA state + backup codes on reset — an email-token reset must not disable the second factor (ADS-1163)', async () => {
    mocks.hasherMock.hash.mockResolvedValueOnce('hash');
    mocks.clientScript([userRowFixture({ two_factor_enabled: true })]);
    await resetPassword(mocks.deps, null, { resetToken: 'tok', newPassword: 'DevPassword123!' });
    const sql = realQueries(mocks.clientMock.query)[0][0] as string;
    // Resetting the password from an inbox-delivered token must leave the
    // second factor intact — otherwise inbox compromise alone bypasses 2FA.
    expect(sql).not.toContain('two_factor_secret');
    expect(sql).not.toContain('two_factor_enabled');
    expect(sql).not.toContain('two_factor_last_step');
    expect(sql).not.toContain('two_factor_secret_pending');
    expect(sql).not.toContain('two_factor_pending_expires_at');
    expect(sql).not.toContain('backup_codes');
  });
});

describe('redeemInvitation', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => vi.resetAllMocks());

  it('rejects a missing token', async () => {
    await expect(
      redeemInvitation(mocks.deps, null, { invitationToken: '', newPassword: 'DevPassword123!' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects short passwords', async () => {
    await expect(
      redeemInvitation(mocks.deps, null, { invitationToken: 'tok', newPassword: 'short' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a long but weak password and writes nothing', async () => {
    await expectStrongPasswordRejection(
      redeemInvitation(mocks.deps, null, { invitationToken: 'tok', newPassword: WEAK_PASSWORD })
    );
    expectNothingWritten(mocks);
  });

  it('rejects an invalid or expired invitation token', async () => {
    mocks.hasherMock.hash.mockResolvedValueOnce('hash');
    mocks.clientScript([]); // invitation UPDATE matches nothing
    await expect(
      redeemInvitation(mocks.deps, null, { invitationToken: 'bad', newPassword: 'DevPassword123!' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('sets the password, activates the account, and returns the user on success', async () => {
    mocks.hasherMock.hash.mockResolvedValueOnce('hash');
    mocks.clientScript([{ user_id: 'usr-1' }]); // invitation UPDATE
    mocks.clientScript([userRowFixture({ status: 'active', email_verified: true })]); // users UPDATE
    const res = await redeemInvitation(mocks.deps, null, {
      invitationToken: 'tok',
      newPassword: 'DevPassword123!',
    });
    expect(res.user?.userId).toBe('usr-1');
    const queries = realQueries(mocks.clientMock.query);
    expect(String(queries[0][0])).toContain('auth.user_invitations');
    expect(String(queries[0][0])).toContain("status = 'accepted'");
    expect(String(queries[1][0])).toContain('auth.users');
    expect(String(queries[1][0])).toContain("status = 'active'");
    expect(String(queries[1][0])).toContain('email_verified = true');
  });

  it('hashes the incoming token before querying — never compares it raw', async () => {
    mocks.hasherMock.hash.mockResolvedValueOnce('hash');
    mocks.clientScript([{ user_id: 'usr-1' }]);
    mocks.clientScript([userRowFixture()]);
    await redeemInvitation(mocks.deps, null, {
      invitationToken: 'raw-token',
      newPassword: 'DevPassword123!',
    });
    const queries = realQueries(mocks.clientMock.query);
    const params = queries[0][1] as unknown[];
    expect(params[0]).not.toBe('raw-token');
    expect(params[0]).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('changePassword', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => vi.resetAllMocks());

  it('rejects unauthenticated', async () => {
    await expect(
      changePassword(mocks.deps, null, { currentPassword: 'x', newPassword: 'DevPassword123!' })
    ).rejects.toBeInstanceOf(HandlerError);
  });

  it('rejects a long but weak new password and writes nothing', async () => {
    await expectStrongPasswordRejection(
      changePassword(mocks.deps, PRINCIPAL, {
        currentPassword: 'right',
        newPassword: WEAK_PASSWORD,
      })
    );
    expectNothingWritten(mocks);
  });

  it('accepts a weak CURRENT password so legacy accounts can still change it', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ password: 'existing-hash' }] });
    mocks.hasherMock.compare.mockResolvedValueOnce(true);
    mocks.hasherMock.hash.mockResolvedValueOnce('new-hash');
    const res = await changePassword(mocks.deps, PRINCIPAL, {
      currentPassword: 'hunter22',
      newPassword: 'DevPassword123!',
    });
    expect(res.ok).toBe(true);
  });

  it('rejects when current password is wrong', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ password: 'existing-hash' }] });
    mocks.hasherMock.compare.mockResolvedValueOnce(false);
    await expect(
      changePassword(mocks.deps, PRINCIPAL, {
        currentPassword: 'wrong',
        newPassword: 'DevPassword123!',
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('hashes + updates when current password matches', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ password: 'existing-hash' }] });
    mocks.hasherMock.compare.mockResolvedValueOnce(true);
    mocks.hasherMock.hash.mockResolvedValueOnce('new-hash');
    const res = await changePassword(mocks.deps, PRINCIPAL, {
      currentPassword: 'right',
      newPassword: 'DevPassword123!',
    });
    expect(res.ok).toBe(true);
    expect(realQueries(mocks.clientMock.query)[0][1]).toContain('new-hash');
    // Stamps the access-token revocation watermark.
    expect(String(realQueries(mocks.clientMock.query)[0][0])).toContain(
      'tokens_valid_from = now()'
    );
  });

  it("revokes all of the user's refresh tokens (sessions) on change", async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ password: 'existing-hash' }] });
    mocks.hasherMock.compare.mockResolvedValueOnce(true);
    mocks.hasherMock.hash.mockResolvedValueOnce('new-hash');
    await changePassword(mocks.deps, PRINCIPAL, {
      currentPassword: 'right',
      newPassword: 'DevPassword123!',
    });
    const revoke = realQueries(mocks.clientMock.query).find(
      q => /auth\.refresh_tokens/.test(String(q[0])) && /is_revoked = true/.test(String(q[0]))
    );
    expect(revoke).toBeDefined();
    expect(revoke?.[1]).toContain('usr-1');
  });
});

describe('updateAccount', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => vi.resetAllMocks());

  it('rejects unauthenticated', async () => {
    await expect(updateAccount(mocks.deps, null, {})).rejects.toBeInstanceOf(HandlerError);
  });

  it('returns the current row when nothing is supplied', async () => {
    const u = userRowFixture();
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [u] });
    const res = await updateAccount(mocks.deps, PRINCIPAL, {});
    expect(res.user?.userId).toBe(u.user_id);
  });

  it('updates only the supplied fields', async () => {
    const updated = userRowFixture({ first_name: 'Joey', timezone: 'Europe/London' });
    mocks.clientScript([updated]);
    const res = await updateAccount(mocks.deps, PRINCIPAL, {
      firstName: 'Joey',
      timezone: 'Europe/London',
    });
    expect(res.user?.firstName).toBe('Joey');
    const sql = realQueries(mocks.clientMock.query)[0][0] as string;
    expect(sql).toContain('first_name = $1');
    expect(sql).toContain('timezone = $2');
    expect(sql).not.toContain('last_name');
  });

  it('saves the county and returns it on the user', async () => {
    mocks.clientScript([userRowFixture({ county: 'Kent' })]);
    const res = await updateAccount(mocks.deps, PRINCIPAL, { county: 'Kent' });
    expect(res.user?.county).toBe('Kent');
    const [sql, params] = realQueries(mocks.clientMock.query)[0] as [string, unknown[]];
    expect(sql).toContain('county = $1');
    expect(params[0]).toBe('Kent');
  });

  // Decoded payloads of every event published on `subject`.
  const publishedPayloads = (subject: string): Array<Record<string, unknown>> =>
    mocks.natsMock.publish.mock.calls
      .filter(c => c[0] === subject)
      .map(c => {
        const data = c[1] as Uint8Array | string;
        const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
        return JSON.parse(text).payload;
      });

  it('announces a name change so services holding a copy of it stay current', async () => {
    mocks.clientScript([
      userRowFixture({
        first_name: 'Joey',
        updated_at: new Date('2026-03-01T10:00:00Z'),
      }),
    ]);

    await updateAccount(mocks.deps, PRINCIPAL, { firstName: 'Joey' });

    expect(publishedPayloads('auth.userProfileChanged')).toEqual([
      {
        userId: 'usr-1',
        firstName: 'Joey',
        lastName: 'Jenkinson',
        email: 'a@example.com',
        updatedAt: '2026-03-01T10:00:00.000Z',
      },
    ]);
  });

  it('does not announce a profile change when the name is untouched', async () => {
    mocks.clientScript([userRowFixture({ timezone: 'Europe/London' })]);

    await updateAccount(mocks.deps, PRINCIPAL, { timezone: 'Europe/London' });

    expect(publishedPayloads('auth.userProfileChanged')).toEqual([]);
  });
});
