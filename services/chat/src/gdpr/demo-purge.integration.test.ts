// Real-Postgres coverage for the chat slice of the staging demo purge: what a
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

describe.skipIf(!process.env.DATABASE_URL)('chat demo purge', () => {
  beforeAll(async () => {
    db = await createTestDatabase({
      schemaPrefix: 'chat',
      exactSchemaName: true,
      migrationsDir: MIGRATIONS_DIR,
      registerTsxLoader: true,
    });
  }, SETUP_TIMEOUT_MS);

  afterAll(async () => {
    await db?.drop();
  }, SETUP_TIMEOUT_MS);

  it("deletes a purged adopter's chats and a purged rescue's chats, keeping the rest", async () => {
    const demoUser = randomUUID();
    const realUser = randomUUID();
    const demoRescue = randomUUID();
    const realRescue = randomUUID();
    const adopterChat = randomUUID();
    const rescueChat = randomUUID();
    const realChat = randomUUID();
    await db.pool.query(
      `INSERT INTO chats (chat_id, rescue_id) VALUES ($1, $4), ($2, $5), ($3, $4)`,
      [adopterChat, rescueChat, realChat, realRescue, demoRescue]
    );
    await db.pool.query(
      `INSERT INTO chat_participants (chat_participant_id, chat_id, participant_id, role)
       VALUES ($1, $2, $3, 'user'), ($4, $5, $6, 'user')`,
      [randomUUID(), adopterChat, demoUser, randomUUID(), realChat, realUser]
    );
    await db.pool.query(
      `INSERT INTO messages (message_id, chat_id, sender_id, content) VALUES ($1, $2, $3, 'hi')`,
      [randomUUID(), adopterChat, demoUser]
    );

    await run(client => purgeDemoUsers(client, { userIds: [demoUser], emails: [] }));
    await run(client => purgeDemoRescues(client, { rescueIds: [demoRescue] }));

    expect(await ids('SELECT chat_id AS id FROM chats')).toEqual([realChat]);
    expect(await ids('SELECT message_id AS id FROM messages')).toEqual([]);
    expect(await ids('SELECT participant_id AS id FROM chat_participants')).toEqual([realUser]);
  });
});
