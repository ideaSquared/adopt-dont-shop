// Real-Postgres coverage for the applications slice of the staging demo purge: what a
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

describe.skipIf(!process.env.DATABASE_URL)('applications demo purge', () => {
  beforeAll(async () => {
    db = await createTestDatabase({
      schemaPrefix: 'applications',
      exactSchemaName: true,
      migrationsDir: MIGRATIONS_DIR,
      registerTsxLoader: true,
    });
  }, SETUP_TIMEOUT_MS);

  afterAll(async () => {
    await db?.drop();
  }, SETUP_TIMEOUT_MS);

  it('deletes applications by a purged user or to a purged rescue, with their documents and events', async () => {
    const demoUser = randomUUID();
    const demoRescue = randomUUID();
    const byDemoUser = randomUUID();
    const toDemoRescue = randomUUID();
    const real = randomUUID();
    await db.pool.query(
      `INSERT INTO applications (application_id, user_id, pet_id, rescue_id)
       VALUES ($1, $2, gen_random_uuid(), $6), ($3, $7, gen_random_uuid(), $4), ($5, $7, gen_random_uuid(), $6)`,
      [byDemoUser, demoUser, toDemoRescue, demoRescue, real, randomUUID(), randomUUID()]
    );
    for (const applicationId of [byDemoUser, toDemoRescue, real]) {
      await db.pool.query(
        `INSERT INTO application_documents (document_id, application_id, type, filename, url)
         VALUES ($1, $2, 'id', 'f', 'u')`,
        [randomUUID(), applicationId]
      );
      await db.pool.query(
        `INSERT INTO application_events (event_id, aggregate_id, version, event_type, event_data, occurred_at)
         VALUES ($1, $2, 1, 'created', '{}', now())`,
        [randomUUID(), applicationId]
      );
    }
    await db.pool.query(`INSERT INTO application_preferences (user_id) VALUES ($1)`, [demoUser]);

    await run(client => purgeDemoUsers(client, { userIds: [demoUser], emails: [] }));
    await run(client => purgeDemoRescues(client, { rescueIds: [demoRescue] }));

    expect(await ids('SELECT application_id AS id FROM applications')).toEqual([real]);
    expect(await ids('SELECT application_id AS id FROM application_documents')).toEqual([real]);
    expect(await ids('SELECT aggregate_id AS id FROM application_events')).toEqual([real]);
    expect(await ids('SELECT user_id AS id FROM application_preferences')).toEqual([]);
  });
});
