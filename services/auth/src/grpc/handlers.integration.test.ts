// Real-Postgres integration coverage for the RBAC seed → loadPrincipal →
// hasPermission path (ADS-1315).
//
// handlers.test.ts covers loadPrincipal against a mocked pool (asserting the
// SQL shape). This suite instead runs the ACTUAL migrations — including the
// RBAC seed migrations (016_seed_core_rbac.ts, 033_seed_rbac_drift_
// permissions.ts, …) that grant permissions to roles — against a real,
// throwaway schema, then exercises the full resolution chain a real login
// exercises: seed a user with a role → loadPrincipal resolves their
// permissions from `auth.role_permissions` → hasPermission (from
// @adopt-dont-shop/authz) evaluates the resolved Principal. A mocked-pool
// test can assert the SQL was called; only a real database can prove the
// seeded grants actually produce the intended allow/deny outcome.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see
// docs/testing.md for how to run these locally and in CI.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { hasPermission } from '@adopt-dont-shop/authz';
import type { Permission, UserId } from '@adopt-dont-shop/lib.types';
import { makeNatsDouble, testPrincipal, type TestDatabase } from '@adopt-dont-shop/test-utils';

import { bootstrapSuperAdmin } from '../db/bootstrap-admin-core.js';
import { createExclusiveTestDatabase } from '../../test/helpers/exclusive-test-database.js';
import { createSoftwareAuthenticator } from '../../test/helpers/software-authenticator.js';
import { eraseAuth } from '../gdpr/erase.js';
import { changePassword, hashToken, resetPassword } from './account-handlers.js';
import { adminResetPassword } from './admin-handlers.js';
import { confirmEmailChange } from './email-change-handlers.js';
import { loadPrincipal, type HandlerDeps } from './handlers.js';
import { createPasskeyHandlers } from './passkey-handlers.js';

// Mirrors src/db/migrate.ts's own path resolution — this test file lives at
// src/grpc/, one directory below src/, same as src/db/.
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

// Migration 027_encrypt_totp_secrets.ts reads ENCRYPTION_KEY directly from
// process.env to backfill existing TOTP secrets — the same env var
// `pnpm db:migrate` requires in every real environment. Set before any
// createTestDatabase() call below runs the migrations.
process.env.ENCRYPTION_KEY ??= 'a'.repeat(64);

const DB_OPTIONS = {
  schemaPrefix: 'auth',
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
  await db.pool.query('TRUNCATE auth.users, auth.event_outbox CASCADE');
});

// Each test starts with no users (nor anything that references one); the roles
// and grants the migrations seed are kept, since the tests resolve them.

// loadPrincipal only touches deps.pool; the rest of HandlerDeps is unused by
// it but required by the type, so these are inert stubs (never invoked) —
// the real repo convention for this, see handlers.test.ts's own deps builder.
function buildDeps(pool: HandlerDeps['pool']): HandlerDeps {
  return {
    pool,
    nats: makeNatsDouble().connection,
    passwordHasher: {
      compare: async () => false,
      hash: async () => 'unused',
    },
    tokenIssuer: {
      mint: async () => {
        throw new Error('tokenIssuer is not exercised by this test');
      },
      verifyAccess: async () => {
        throw new Error('tokenIssuer is not exercised by this test');
      },
      verifyRefresh: async () => {
        throw new Error('tokenIssuer is not exercised by this test');
      },
    },
    encryptionKey: 'a'.repeat(64),
  };
}

describe.skipIf(!process.env.DATABASE_URL)(
  'RBAC seed grants resolving through loadPrincipal / hasPermission (real Postgres)',
  () => {
    it('grants an adopter their seeded permissions and denies a rescue_staff-only permission', async () => {
      const { pool } = db;
      const deps = buildDeps(pool);
      const userId = randomUUID();

      await pool.query(
        `INSERT INTO auth.users (user_id, email, password, user_type)
         VALUES ($1, $2, 'hashed', 'adopter')`,
        [userId, `${userId}@example.test`]
      );

      const { roles, permissions } = await loadPrincipal(deps, userId);

      expect(roles).toEqual(['adopter']);

      // randomUUID() returns a plain string; UserId is a branded string
      // with no runtime representation, so a cast is the only way to
      // construct one — mirrors testPrincipal's own default in
      // principal-builders.ts.
      const principal = testPrincipal({
        userId: userId as UserId,
        roles,
        permissions,
      });

      // Seeded for `adopter` by 016_seed_core_rbac.ts.
      expect(hasPermission(principal, 'pets.read' as Permission)).toBe(true);
      // Seeded for `rescue_staff`, NOT `adopter` — proves the grant is
      // role-scoped, not a blanket allow.
      expect(hasPermission(principal, 'applications.approve' as Permission)).toBe(false);
    });

    it('grants a rescue_staff user permissions an adopter does not have', async () => {
      const { pool } = db;
      const deps = buildDeps(pool);
      const userId = randomUUID();

      await pool.query(
        `INSERT INTO auth.users (user_id, email, password, user_type)
         VALUES ($1, $2, 'hashed', 'rescue_staff')`,
        [userId, `${userId}@example.test`]
      );

      const { roles, permissions } = await loadPrincipal(deps, userId);
      // See the comment on the first test's testPrincipal() call for why
      // this cast is needed.
      const principal = testPrincipal({ userId: userId as UserId, roles, permissions });

      expect(hasPermission(principal, 'applications.approve' as Permission)).toBe(true);
      expect(hasPermission(principal, 'pets.create' as Permission)).toBe(true);
    });

    it('resolves no permissions (real NOT_FOUND) for a user that does not exist', async () => {
      const { pool } = db;
      const deps = buildDeps(pool);

      await expect(loadPrincipal(deps, randomUUID())).rejects.toThrow(/not found/);
    });
  }
);

// Lives in this file, not its own, because the exact schema ("auth") must not
// be used by two files at once — tests within one file run sequentially.
describe.skipIf(!process.env.DATABASE_URL)(
  'bootstrapSuperAdmin concurrency (real Postgres)',
  () => {
    it('lets exactly one of two concurrent runs create a super_admin; the other refuses', async () => {
      const { pool } = db;
      // withTransaction checks out its own connection per call, so the two
      // runs below are independent backend sessions racing on the lock.
      const deps = {
        pool,
        nats: makeNatsDouble().connection,
        hash: async () => 'hashed',
      };
      const run = (email: string) =>
        bootstrapSuperAdmin(deps, {
          email,
          firstName: 'Ada',
          lastName: 'Admin',
          password: 'CorrectHorse-Battery1!',
        });

      const results = await Promise.allSettled([
        run('first@example.test'),
        run('second@example.test'),
      ]);

      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.filter(r => r.status === 'rejected');
      expect(rejected).toHaveLength(1);
      expect(rejected[0]).toMatchObject({ reason: { code: 'ALREADY_EXISTS' } });

      const { rows } = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM auth.users WHERE user_type = 'super_admin'`
      );
      expect(rows[0]?.count).toBe('1');
    });
  }
);

describe.skipIf(!process.env.DATABASE_URL)('passkeys (real Postgres)', () => {
  const passkeys = createPasskeyHandlers({
    rpId: 'localhost',
    origins: ['http://localhost:3000'],
  });

  const passkeyDeps = (): HandlerDeps => ({
    ...buildDeps(db.pool),
    passwordHasher: { compare: async () => true, hash: async () => 'hashed' },
    tokenIssuer: {
      ...buildDeps(db.pool).tokenIssuer,
      mint: async () => ({
        pair: {
          accessToken: 'access',
          refreshToken: randomUUID(),
          accessExpiresAt: '2030-01-01T00:00:00Z',
          refreshExpiresAt: '2030-01-01T00:00:00Z',
        },
        accessJti: randomUUID(),
        accessExpiresAt: new Date('2030-01-01'),
        refreshJti: randomUUID(),
        refreshExpiresAt: new Date('2030-01-01'),
      }),
    },
  });

  const registerPasskey = async (deps: HandlerDeps) => {
    const userId = randomUUID();
    await db.pool.query(
      `INSERT INTO auth.users (user_id, email, password, user_type, status, email_verified)
       VALUES ($1, $2, 'hashed', 'adopter', 'active', true)`,
      [userId, `${userId}@example.test`]
    );
    // UserId is a branded string; see the first test in this file.
    const principal = testPrincipal({ userId: userId as UserId });
    const device = createSoftwareAuthenticator();
    const begun = await passkeys.beginPasskeyRegistration(deps, principal, { password: 'pw' });
    await passkeys.finishPasskeyRegistration(deps, principal, {
      name: 'Laptop',
      credentialJson: device.create(begun.optionsJson),
    });
    return { userId, principal, device };
  };

  const signIn = async (
    deps: HandlerDeps,
    device: ReturnType<typeof createSoftwareAuthenticator>
  ) => {
    const { optionsJson } = await passkeys.beginPasskeyLogin(deps, null, {});
    return passkeys.finishPasskeyLogin(deps, null, { credentialJson: device.get(optionsJson) });
  };

  it('registers a passkey, signs in with it and records the use', async () => {
    const deps = passkeyDeps();
    const { userId, principal, device } = await registerPasskey(deps);

    const session = await signIn(deps, device);

    expect(session.user?.userId).toBe(userId);
    expect(session.permissions).toContain('pets.read');
    const { passkeys: listed } = await passkeys.listPasskeys(deps, principal, {});
    expect(listed).toEqual([expect.objectContaining({ name: 'Laptop', backedUp: false })]);
    expect(listed[0]?.lastUsedAt).toBeDefined();
  });

  it('burns a login challenge when two requests replay it at once', async () => {
    const deps = passkeyDeps();
    const { device } = await registerPasskey(deps);
    const { optionsJson } = await passkeys.beginPasskeyLogin(deps, null, {});
    const credentialJson = device.get(optionsJson);

    const results = await Promise.allSettled([
      passkeys.finishPasskeyLogin(deps, null, { credentialJson }),
      passkeys.finishPasskeyLogin(deps, null, { credentialJson }),
    ]);

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('refuses an expired challenge', async () => {
    const deps = passkeyDeps();
    const { device } = await registerPasskey(deps);
    const { optionsJson } = await passkeys.beginPasskeyLogin(deps, null, {});
    await db.pool.query(`UPDATE auth.webauthn_challenges SET expires_at = now()`);

    await expect(
      passkeys.finishPasskeyLogin(deps, null, { credentialJson: device.get(optionsJson) })
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('stops working after a password reset', async () => {
    const deps = passkeyDeps();
    const { userId, device } = await registerPasskey(deps);
    await db.pool.query(`UPDATE auth.users SET reset_token_hash = $1 WHERE user_id = $2`, [
      hashToken('reset-me'),
      userId,
    ]);

    await resetPassword(deps, null, {
      resetToken: 'reset-me',
      newPassword: 'CorrectHorse-Battery1!',
    });

    await expect(signIn(deps, device)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('is deleted when the account is erased', async () => {
    const deps = passkeyDeps();
    const { userId } = await registerPasskey(deps);
    const client = await db.pool.connect();
    try {
      await eraseAuth(client, {
        userId,
        correlationId: randomUUID(),
        requestedAt: new Date().toISOString(),
      });
    } finally {
      client.release();
    }

    const { rows } = await db.pool.query(`SELECT 1 FROM auth.passkeys WHERE user_id = $1`, [
      userId,
    ]);
    expect(rows).toEqual([]);
  });
});

describe.skipIf(!process.env.DATABASE_URL)('pending email change (real Postgres)', () => {
  const NEW_PASSWORD = 'CorrectHorse-Battery1!';

  const passwordDeps = (): HandlerDeps => ({
    ...buildDeps(db.pool),
    passwordHasher: { compare: async () => true, hash: async () => 'hashed' },
  });

  const userWithPendingChange = async () => {
    const userId = randomUUID();
    await db.pool.query(
      `INSERT INTO auth.users (user_id, email, password, user_type, status, email_verified,
                               reset_token_hash, pending_email, email_change_token_hash,
                               email_change_expires_at)
       VALUES ($1, $2, 'hashed', 'adopter', 'active', true, $3, 'new@example.test', $4,
               now() + interval '1 hour')`,
      [userId, `${userId}@example.test`, hashToken('reset-me'), hashToken('change-me')]
    );
    return userId;
  };

  const emailOf = async (userId: string) => {
    const { rows } = await db.pool.query<{ email: string }>(
      `SELECT email FROM auth.users WHERE user_id = $1`,
      [userId]
    );
    return rows[0]?.email;
  };

  it('is confirmed by its link while the password stays the same', async () => {
    const userId = await userWithPendingChange();
    await confirmEmailChange(passwordDeps(), null, { token: 'change-me' });
    expect(await emailOf(userId)).toBe('new@example.test');
  });

  it.each([
    [
      'the user resets their password',
      (deps: HandlerDeps) =>
        resetPassword(deps, null, { resetToken: 'reset-me', newPassword: NEW_PASSWORD }),
    ],
    [
      'the user changes their password',
      (deps: HandlerDeps, userId: string) =>
        // UserId is a branded string; see the first test in this file.
        changePassword(deps, testPrincipal({ userId: userId as UserId }), {
          currentPassword: 'pw',
          newPassword: NEW_PASSWORD,
        }),
    ],
    [
      'an admin resets the password',
      (deps: HandlerDeps, userId: string) =>
        adminResetPassword(deps, testPrincipal({ roles: ['super_admin'] }), { userId }),
    ],
  ])('is dropped when %s', async (_when, setPassword) => {
    const deps = passwordDeps();
    const userId = await userWithPendingChange();

    await setPassword(deps, userId);

    await expect(confirmEmailChange(deps, null, { token: 'change-me' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    expect(await emailOf(userId)).toBe(`${userId}@example.test`);
  });
});
