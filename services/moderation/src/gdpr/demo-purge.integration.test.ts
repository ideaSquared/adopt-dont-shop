// Real-Postgres coverage for the moderation slice of the staging demo purge: what a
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

describe.skipIf(!process.env.DATABASE_URL)('moderation demo purge', () => {
  beforeAll(async () => {
    db = await createTestDatabase({
      schemaPrefix: 'moderation',
      exactSchemaName: true,
      migrationsDir: MIGRATIONS_DIR,
      registerTsxLoader: true,
    });
  }, SETUP_TIMEOUT_MS);

  afterAll(async () => {
    await db?.drop();
  }, SETUP_TIMEOUT_MS);

  it('deletes reports filed by a purged user or about a purged rescue, keeping the rest', async () => {
    const demoUser = randomUUID();
    const demoRescue = randomUUID();
    const insertReport = async (reporterId: string, entityType: string, entityId: string) => {
      const reportId = randomUUID();
      await db.pool.query(
        `INSERT INTO reports (report_id, reporter_id, reported_entity_type, reported_entity_id, category, title, description)
         VALUES ($1, $2, $3, $4, 'spam', 't', 'd')`,
        [reportId, reporterId, entityType, entityId]
      );
      return reportId;
    };
    await insertReport(demoUser, 'user', randomUUID());
    await insertReport(randomUUID(), 'rescue', demoRescue);
    const real = await insertReport(randomUUID(), 'rescue', randomUUID());

    await run(client => purgeDemoUsers(client, { userIds: [demoUser], emails: [] }));
    await run(client => purgeDemoRescues(client, { rescueIds: [demoRescue] }));

    expect(await ids('SELECT report_id AS id FROM reports')).toEqual([real]);
  });
});
