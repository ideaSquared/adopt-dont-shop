import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import type { Permission, UserId } from '@adopt-dont-shop/lib.types';

import type { HandlerDeps } from './handlers.js';
import { exportUserData, requestAccountDeletion } from './privacy-handlers.js';

// --- Principals -------------------------------------------------------

const EXPORT_ADMIN: Principal = {
  userId: 'svc-export-admin' as UserId,
  roles: ['admin'],
  permissions: ['admin.data.export' as Permission],
};

const DELETE_ADMIN: Principal = {
  userId: 'svc-delete-admin' as UserId,
  roles: ['admin'],
  permissions: ['users.delete' as Permission],
};

const NO_PERMS: Principal = {
  userId: 'usr-nobody' as UserId,
  roles: ['adopter'],
  permissions: [],
};

// Business writes issued on the transaction client (outbox plumbing excluded).
const writeSqls = (m: ReturnType<typeof makeMocks>) =>
  (m.clientMock.query.mock.calls as Array<[string]>)
    .map(([sql]) => sql)
    .filter(sql => /^\s*(UPDATE|INSERT|DELETE)/i.test(sql) && !sql.includes('event_outbox'));

// --- Mocks ------------------------------------------------------------

const LOCK_SQL = /^\s*SELECT user_id FROM auth\.users[\s\S]*FOR NO KEY UPDATE/;

function makeMocks() {
  const clientScript: Array<{ rows: unknown[] }> = [];
  const client = {
    query: vi.fn(async (sql: string, _params?: unknown[]) => {
      const op = sql.trim().split(/\s+/)[0].toUpperCase();
      if (op === 'BEGIN' || op === 'COMMIT' || op === 'ROLLBACK') {
        return { rows: [] };
      }
      // The event_outbox INSERT/DELETE are framework infrastructure owned by
      // withTransaction's transactional outbox, not queries the handler under
      // test issues. Make them transparent so the scripted responses still line
      // up with the handler's own business queries.
      if (sql.includes('event_outbox')) {
        return { rows: [] };
      }
      // The guard's row lock is its own statement; answer it without
      // consuming a scripted response so scripts stay about the handler's reads.
      if (LOCK_SQL.test(sql)) {
        return { rows: [{ user_id: 'usr-1' }] };
      }
      const next = clientScript.shift();
      if (!next) {
        throw new Error(`client.query unscripted: ${sql.slice(0, 80)}`);
      }
      return next;
    }),
    release: vi.fn(),
  };
  const pool = {
    connect: vi.fn().mockResolvedValue(client),
    query: vi.fn(),
  };
  const natsPublish = vi.fn();
  const nats = { publish: natsPublish, jetstream: () => ({ publish: natsPublish }) };
  const deps: HandlerDeps = {
    pool: pool as unknown as Pool,
    nats: nats as unknown as NatsConnection,
    passwordHasher: { hash: vi.fn(), verify: vi.fn() } as unknown as HandlerDeps['passwordHasher'],
    tokenIssuer: {} as unknown as HandlerDeps['tokenIssuer'],
    encryptionKey: 'a'.repeat(64),
  };
  return { deps, poolMock: pool, clientMock: client, natsMock: nats, clientScript };
}

const userRow = (overrides: Record<string, unknown> = {}) => ({
  user_id: 'usr-1',
  email: 'jane@example.com',
  password: 'hashed',
  first_name: 'Jane',
  last_name: 'Doe',
  email_verified: true,
  phone_verified: false,
  two_factor_enabled: false,
  status: 'active',
  user_type: 'adopter',
  profile_image_url: null,
  bio: null,
  timezone: 'UTC',
  language: 'en',
  country: null,
  city: null,
  county: null,
  last_login_at: null,
  locked_until: null,
  login_attempts: 0,
  created_at: new Date('2026-06-01T00:00:00Z'),
  updated_at: new Date('2026-06-01T00:00:00Z'),
  ...overrides,
});

const prefsRow = (overrides: Record<string, unknown> = {}) => ({
  user_id: 'usr-1',
  profile_visibility: 'public' as const,
  show_last_seen: true,
  show_location: false,
  allow_search_indexing: true,
  allow_data_export: true,
  created_at: new Date('2026-06-01T00:00:00Z'),
  updated_at: new Date('2026-06-01T00:00:00Z'),
  ...overrides,
});

// --- exportUserData ---------------------------------------------------

describe('exportUserData', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => vi.resetAllMocks());

  it('rejects a missing user_id', async () => {
    await expect(exportUserData(mocks.deps, EXPORT_ADMIN, { userId: '' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('rejects callers without admin.data.export requesting someone else', async () => {
    await expect(exportUserData(mocks.deps, NO_PERMS, { userId: 'usr-1' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('allows a caller with no admin permission to export their own data (self-service)', async () => {
    mocks.clientScript.push({ rows: [userRow({ user_id: 'usr-nobody' })] }); // user
    mocks.clientScript.push({ rows: [] }); // prefs absent

    const res = await exportUserData(mocks.deps, NO_PERMS, { userId: 'usr-nobody' });

    expect(res.user?.userId).toBe('usr-nobody');
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('auth.actionTaken');
  });

  it('returns NOT_FOUND when the user does not exist', async () => {
    mocks.clientScript.push({ rows: [] }); // user select
    await expect(
      exportUserData(mocks.deps, EXPORT_ADMIN, { userId: 'ghost' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('exports the profile + privacy preferences + a snapshot timestamp, and audits the export', async () => {
    mocks.clientScript.push({ rows: [userRow()] }); // user
    mocks.clientScript.push({ rows: [prefsRow()] }); // prefs

    const res = await exportUserData(mocks.deps, EXPORT_ADMIN, { userId: 'usr-1' });

    expect(res.user?.userId).toBe('usr-1');
    expect(res.user?.email).toBe('jane@example.com');
    expect(res.privacyPreferences?.allowDataExport).toBe(true);
    expect(res.exportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // The prefs read is non-creating (a plain SELECT, no INSERT).
    const prefsCall = mocks.clientMock.query.mock.calls.find(([sql]) =>
      sql.includes('SELECT * FROM user_privacy_prefs')
    );
    expect(prefsCall).toBeDefined();
    // A forensic trail is published for the export (Art. 15/20 access).
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('auth.actionTaken');
  });

  it('omits privacy preferences when the user has no prefs row', async () => {
    mocks.clientScript.push({ rows: [userRow()] }); // user
    mocks.clientScript.push({ rows: [] }); // prefs absent

    const res = await exportUserData(mocks.deps, EXPORT_ADMIN, { userId: 'usr-1' });

    expect(res.user?.userId).toBe('usr-1');
    expect(res.privacyPreferences).toBeUndefined();
  });
});

// --- requestAccountDeletion -------------------------------------------

describe('requestAccountDeletion', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => vi.resetAllMocks());

  it('rejects a missing user_id', async () => {
    await expect(
      requestAccountDeletion(mocks.deps, DELETE_ADMIN, { userId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects callers without users.delete', async () => {
    await expect(
      requestAccountDeletion(mocks.deps, NO_PERMS, { userId: 'usr-1' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('refuses self-deletion', async () => {
    await expect(
      requestAccountDeletion(mocks.deps, DELETE_ADMIN, { userId: DELETE_ADMIN.userId })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it.each(['admin', 'moderator', 'super_admin'])(
    'refuses a plain admin scheduling deletion of a %s account',
    async userType => {
      mocks.clientScript.push({ rows: [{ user_type: userType, extra_roles: [] }] }); // assertMayActOnTarget (locked)
      await expect(
        requestAccountDeletion(mocks.deps, DELETE_ADMIN, { userId: 'usr-1' })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      expect(writeSqls(mocks)).toEqual([]);
      expect(mocks.natsMock.publish).not.toHaveBeenCalled();
    }
  );

  it('lets a super_admin schedule deletion of an admin account', async () => {
    const superDeleter: Principal = { ...DELETE_ADMIN, roles: ['super_admin'] };
    mocks.clientScript.push({ rows: [{ user_type: 'admin', extra_roles: [] }] }); // assertMayActOnTarget (locked)
    mocks.clientScript.push({ rows: [{ deletion_scheduled_at: null }] });
    mocks.clientScript.push({ rows: [] });
    await requestAccountDeletion(mocks.deps, superDeleter, { userId: 'usr-1' });
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('auth.accountDeletionRequested');
  });

  it('returns NOT_FOUND when the user does not exist', async () => {
    mocks.clientScript.push({ rows: [] }); // assertMayActOnTarget: locked target lookup
    await expect(
      requestAccountDeletion(mocks.deps, DELETE_ADMIN, { userId: 'ghost' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('is idempotent when deletion is already scheduled (no re-deactivate / publish)', async () => {
    mocks.clientScript.push({ rows: [{ user_type: 'adopter', extra_roles: [] }] }); // assertMayActOnTarget (locked)
    const scheduled = new Date('2026-12-01T00:00:00Z');
    mocks.clientScript.push({ rows: [{ deletion_scheduled_at: scheduled }] });

    const res = await requestAccountDeletion(mocks.deps, DELETE_ADMIN, { userId: 'usr-1' });

    expect(res.deletionScheduledFor).toBe(scheduled.toISOString());
    expect(writeSqls(mocks)).toEqual([]); // no UPDATE
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('deactivates, stamps the grace deadline, and publishes the deletion event', async () => {
    mocks.clientScript.push({ rows: [{ user_type: 'adopter', extra_roles: [] }] }); // assertMayActOnTarget (locked)
    mocks.clientScript.push({ rows: [{ deletion_scheduled_at: null }] });
    mocks.clientScript.push({ rows: [] }); // UPDATE

    const before = Date.now();
    const res = await requestAccountDeletion(mocks.deps, DELETE_ADMIN, {
      userId: 'usr-1',
      reason: 'subject access request',
    });

    // ~30 days out.
    const scheduledMs = Date.parse(res.deletionScheduledFor);
    const days = (scheduledMs - before) / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);

    const update = mocks.clientMock.query.mock.calls.find(([sql]) =>
      sql.includes('UPDATE auth.users')
    );
    expect(String(update?.[0])).toContain("status = 'deactivated'");
    expect(String(update?.[0])).toContain('deletion_scheduled_at');
    expect(String(update?.[0])).toContain('tokens_valid_from = now()');
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('auth.accountDeletionRequested');
  });

  it('runs the elevated-target guard first inside the transaction, locking the target row', async () => {
    mocks.clientScript.push({ rows: [{ user_type: 'adopter', extra_roles: [] }] }); // assertMayActOnTarget (locked)
    mocks.clientScript.push({ rows: [{ deletion_scheduled_at: null }] });
    mocks.clientScript.push({ rows: [] }); // UPDATE

    await requestAccountDeletion(mocks.deps, DELETE_ADMIN, { userId: 'usr-1' });

    // The guard reads through the transaction client, never the pool (the
    // pool only sees the post-commit outbox cleanup).
    expect(
      mocks.poolMock.query.mock.calls.filter(c => String(c[0]).includes('auth.user_roles'))
    ).toEqual([]);
    const [lock, read] = (mocks.clientMock.query.mock.calls as Array<[string]>)
      .map(([sql]) => sql.trim())
      .filter(sql => !/^(BEGIN|COMMIT|ROLLBACK)/i.test(sql) && !sql.includes('event_outbox'));
    // Lock in its own statement, then read the roles in a fresh one.
    expect(lock).toContain('FOR NO KEY UPDATE');
    expect(read).toContain('auth.user_roles');
    expect(read).not.toMatch(/FOR (NO KEY )?UPDATE/);
  });
});
