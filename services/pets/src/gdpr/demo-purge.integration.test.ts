// Real-Postgres coverage for the pets slice of the staging demo purge: what a
// purged demo user or rescue takes with it, and what it must leave alone.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { purgeDemoRescues, purgeDemoUsers } from './demo-purge.js';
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

describe.skipIf(!process.env.DATABASE_URL)('pets demo purge', () => {
  beforeAll(async () => {
    db = await createTestDatabase({
      schemaPrefix: 'pets',
      exactSchemaName: true,
      migrationsDir: MIGRATIONS_DIR,
      registerTsxLoader: true,
    });
  }, SETUP_TIMEOUT_MS);

  afterAll(async () => {
    await db?.drop();
  }, SETUP_TIMEOUT_MS);

  it("deletes a purged rescue's pets and a purged user's favourites, keeping everyone else's", async () => {
    const demoRescue = randomUUID();
    const realRescue = randomUUID();
    const demoUser = randomUUID();
    const realUser = randomUUID();
    const demoPet = randomUUID();
    const realPet = randomUUID();
    await db.pool.query(
      `INSERT INTO pets (pet_id, name, type, rescue_id) VALUES ($1, 'A', 'dog', $2), ($3, 'B', 'dog', $4)`,
      [demoPet, demoRescue, realPet, realRescue]
    );
    await db.pool.query(
      `INSERT INTO user_favorites (id, user_id, pet_id) VALUES ($1, $2, $3), ($4, $5, $3)`,
      [randomUUID(), demoUser, realPet, randomUUID(), realUser]
    );

    await run(client => purgeDemoRescues(client, { rescueIds: [demoRescue] }));
    await run(client => purgeDemoUsers(client, { userIds: [demoUser], emails: [] }));

    expect(await ids('SELECT pet_id AS id FROM pets')).toEqual([realPet]);
    expect(await ids('SELECT user_id AS id FROM user_favorites')).toEqual([realUser]);
  });
});
