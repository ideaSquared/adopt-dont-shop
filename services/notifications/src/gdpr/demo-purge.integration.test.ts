// Real-Postgres coverage for the notifications slice of the staging demo purge: what a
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

describe.skipIf(!process.env.DATABASE_URL)('notifications demo purge', () => {
  beforeAll(async () => {
    db = await createTestDatabase({
      schemaPrefix: 'notifications',
      exactSchemaName: true,
      migrationsDir: MIGRATIONS_DIR,
      registerTsxLoader: true,
    });
  }, SETUP_TIMEOUT_MS);

  afterAll(async () => {
    await db?.drop();
  }, SETUP_TIMEOUT_MS);

  it("deletes a purged user's notifications and emails, including emails queued without a user id", async () => {
    const demoUser = randomUUID();
    const realUser = randomUUID();
    await db.pool.query(
      `INSERT INTO notifications (notification_id, user_id, type, channel, title, message)
       VALUES ($1, $2, 'system_announcement', 'in_app', 't', 'm'), ($3, $4, 'system_announcement', 'in_app', 't', 'm')`,
      [randomUUID(), demoUser, randomUUID(), realUser]
    );
    await db.pool.query(
      `INSERT INTO email_queue (email_id, from_email, to_email, subject, html_content, type)
       VALUES ($1, 'f@x', 'demo-abcde12345@example.com', 's', 'h', 'transactional'),
              ($2, 'f@x', 'person@example.org', 's', 'h', 'transactional')`,
      [randomUUID(), randomUUID()]
    );

    await run(client =>
      purgeDemoUsers(client, { userIds: [demoUser], emails: ['demo-abcde12345@example.com'] })
    );

    expect(await ids('SELECT user_id AS id FROM notifications')).toEqual([realUser]);
    expect(await ids('SELECT to_email AS id FROM email_queue')).toEqual(['person@example.org']);
  });
});
