// Real-Postgres coverage for the staging demo-user purge: which accounts are
// deleted, what goes with them, and the event the other services act on.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEMO_USERS_PURGED } from '@adopt-dont-shop/events';
import { makeNatsDouble, type TestDatabase } from '@adopt-dont-shop/test-utils';

import { createExclusiveTestDatabase } from '../test/helpers/exclusive-test-database.js';
import { purgeExpiredDemoUsers } from './demo-purge-job.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

// Migration 027 reads ENCRYPTION_KEY to backfill TOTP secrets.
process.env.ENCRYPTION_KEY ??= 'a'.repeat(64);

const SETUP_TIMEOUT_MS = 120_000;
let db: TestDatabase;

const insertUser = async (email: string, daysOld: number): Promise<string> => {
  const userId = randomUUID();
  await db.pool.query(
    `INSERT INTO users (user_id, email, password, created_at)
     VALUES ($1, $2, 'x', now() - make_interval(days => $3))`,
    [userId, email, daysOld]
  );
  return userId;
};

const remainingUserIds = async (): Promise<string[]> =>
  (await db.pool.query<{ user_id: string }>('SELECT user_id FROM users')).rows.map(r => r.user_id);

const decode = (data: Uint8Array | undefined): { payload: unknown } =>
  JSON.parse(new TextDecoder().decode(data));

describe.skipIf(!process.env.DATABASE_URL)('purgeExpiredDemoUsers', () => {
  beforeAll(async () => {
    db = await createExclusiveTestDatabase({
      schemaPrefix: 'auth',
      exactSchemaName: true,
      migrationsDir: MIGRATIONS_DIR,
      registerTsxLoader: true,
    });
  }, SETUP_TIMEOUT_MS);

  afterAll(async () => {
    await db?.drop();
  }, SETUP_TIMEOUT_MS);

  beforeEach(async () => {
    await db.pool.query('TRUNCATE users, revoked_tokens, event_outbox CASCADE');
  });

  it('deletes demo accounts older than 30 days and announces them', async () => {
    const old = await insertUser('demo-abcde12345@example.com', 31);
    const nats = makeNatsDouble();

    const deleted = await purgeExpiredDemoUsers({ pool: db.pool, nats: nats.connection });

    expect(deleted).toBe(1);
    expect(await remainingUserIds()).toEqual([]);
    const event = nats.published.find(p => p.subject === DEMO_USERS_PURGED);
    expect(decode(event?.data).payload).toEqual({
      userIds: [old],
      emails: ['demo-abcde12345@example.com'],
    });
  });

  it('keeps recent demo accounts and every real account, however old', async () => {
    const recent = await insertUser('demo-zzzzz00000@example.com', 29);
    const real = await insertUser('someone@example.com', 400);
    const lookalike = await insertUser('demo-abc@example.com', 400);
    const nats = makeNatsDouble();

    const deleted = await purgeExpiredDemoUsers({ pool: db.pool, nats: nats.connection });

    expect(deleted).toBe(0);
    expect((await remainingUserIds()).sort()).toEqual([recent, real, lookalike].sort());
    expect(nats.published.filter(p => p.subject === DEMO_USERS_PURGED)).toEqual([]);
  });

  it("removes the deleted users' sessions and revoked tokens", async () => {
    const old = await insertUser('demo-abcde12345@example.com', 31);
    await db.pool.query(
      `INSERT INTO revoked_tokens (jti, user_id, expires_at) VALUES ($1, $2, now() + interval '1 day')`,
      [randomUUID(), old]
    );

    await purgeExpiredDemoUsers({ pool: db.pool, nats: makeNatsDouble().connection });

    const { rows } = await db.pool.query('SELECT 1 FROM revoked_tokens');
    expect(rows).toEqual([]);
  });
});
