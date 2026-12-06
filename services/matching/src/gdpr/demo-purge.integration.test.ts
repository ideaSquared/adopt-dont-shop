// Real-Postgres coverage for the matching slice of the staging demo purge: what a
// purged demo user or rescue takes with it, and what it must leave alone.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { purgeDemoUsers } from './demo-purge.js';
import { createTestDatabase, type TestDatabase } from '@adopt-dont-shop/test-utils';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const SETUP_TIMEOUT_MS = 120_000;
let db: TestDatabase;

const run = async (purge: (client: import('pg').PoolClient) => Promise<void>): Promise<void> => {
  const client = await db.pool.connect();
  try {
    // The subscriber runs each purge in a transaction; so does this.
    await client.query('BEGIN');
    await purge(client);
    await client.query('COMMIT');
  } finally {
    client.release();
  }
};

const ids = async (sql: string): Promise<string[]> =>
  (await db.pool.query<{ id: string }>(sql)).rows.map(r => r.id).sort();

describe.skipIf(!process.env.DATABASE_URL)('matching demo purge', () => {
  beforeAll(async () => {
    db = await createTestDatabase({
      schemaPrefix: 'matching',
      exactSchemaName: true,
      migrationsDir: MIGRATIONS_DIR,
      registerTsxLoader: true,
    });
  }, SETUP_TIMEOUT_MS);

  afterAll(async () => {
    await db?.drop();
  }, SETUP_TIMEOUT_MS);

  it("deletes a purged user's swipes and match profile, keeping everyone else's", async () => {
    const demoUser = randomUUID();
    const realUser = randomUUID();
    await db.pool.query(`INSERT INTO adopter_match_profiles (user_id) VALUES ($1), ($2)`, [
      demoUser,
      realUser,
    ]);
    const session = randomUUID();
    await db.pool.query(`INSERT INTO swipe_sessions (session_id, user_id) VALUES ($1, $2)`, [
      session,
      demoUser,
    ]);
    await db.pool.query(
      `INSERT INTO swipe_actions (swipe_action_id, session_id, pet_id, action, user_id)
       VALUES ($1, $2, $3, 'like', $4)`,
      [randomUUID(), session, randomUUID(), demoUser]
    );

    await run(client => purgeDemoUsers(client, { userIds: [demoUser], emails: [] }));

    expect(await ids('SELECT user_id AS id FROM adopter_match_profiles')).toEqual([realUser]);
    expect(await ids('SELECT session_id AS id FROM swipe_sessions')).toEqual([]);
    expect(await ids('SELECT swipe_action_id AS id FROM swipe_actions')).toEqual([]);
  });
});
