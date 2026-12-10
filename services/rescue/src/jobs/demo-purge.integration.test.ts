// Real-Postgres coverage for the staging demo purge in the rescue schema: old
// demo rescues and everything under them, and a purged user's rows in any
// rescue.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEMO_RESCUES_PURGED } from '@adopt-dont-shop/events';
import { makeNatsDouble, type TestDatabase } from '@adopt-dont-shop/test-utils';

import { createExclusiveTestDatabase } from '../test-support/exclusive-test-database.js';

import { purgeDemoUsers, purgeExpiredDemoRescues } from './demo-purge.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const SETUP_TIMEOUT_MS = 120_000;
let db: TestDatabase;

const insertRescue = async (email: string, daysOld: number): Promise<string> => {
  const rescueId = randomUUID();
  await db.pool.query(
    `INSERT INTO rescues (rescue_id, name, email, address, city, zip_code, contact_person, created_at)
     VALUES ($1, $2 || ' rescue', $2, '1 High St', 'London', 'SW1A 1AA', 'Alex', now() - make_interval(days => $3))`,
    [rescueId, email, daysOld]
  );
  return rescueId;
};

const insertStaff = async (rescueId: string, userId: string): Promise<void> => {
  await db.pool.query(
    `INSERT INTO staff_members (staff_member_id, rescue_id, user_id, added_by) VALUES ($1, $2, $3, $3)`,
    [randomUUID(), rescueId, userId]
  );
};

const insertInvitation = async (rescueId: string, email: string): Promise<void> => {
  await db.pool.query(
    `INSERT INTO invitations (invitation_id, email, rescue_id, expiration)
     VALUES ($1, $2, $3, now() + interval '7 days')`,
    [randomUUID(), email, rescueId]
  );
};

const count = async (table: string): Promise<number> =>
  Number((await db.pool.query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

const decode = (data: Uint8Array | undefined): { payload: unknown } =>
  JSON.parse(new TextDecoder().decode(data));

describe.skipIf(!process.env.DATABASE_URL)('rescue demo purge', () => {
  beforeAll(async () => {
    db = await createExclusiveTestDatabase({
      schemaPrefix: 'rescue',
      exactSchemaName: true,
      migrationsDir: MIGRATIONS_DIR,
      registerTsxLoader: true,
    });
  }, SETUP_TIMEOUT_MS);

  afterAll(async () => {
    await db?.drop();
  }, SETUP_TIMEOUT_MS);

  beforeEach(async () => {
    await db.pool.query('TRUNCATE rescues, billing_events, event_outbox CASCADE');
  });

  describe('purgeExpiredDemoRescues', () => {
    it('deletes demo rescues older than 30 days, with their staff and billing, and announces them', async () => {
      const old = await insertRescue('demo-abcde12345@example.com', 31);
      await insertStaff(old, randomUUID());
      await db.pool.query(
        `INSERT INTO billing_events (event_id, event_type, rescue_id) VALUES ('evt_1', 'x', $1)`,
        [old]
      );
      const nats = makeNatsDouble();

      const deleted = await purgeExpiredDemoRescues({ pool: db.pool, nats: nats.connection });

      expect(deleted).toBe(1);
      expect(await count('rescues')).toBe(0);
      expect(await count('staff_members')).toBe(0);
      expect(await count('billing_events')).toBe(0);
      const event = nats.published.find(p => p.subject === DEMO_RESCUES_PURGED);
      expect(decode(event?.data).payload).toEqual({ rescueIds: [old] });
    });

    it('keeps recent demo rescues and every real rescue, however old', async () => {
      await insertRescue('demo-zzzzz00000@example.com', 29);
      await insertRescue('hello@realrescue.org', 400);
      const nats = makeNatsDouble();

      const deleted = await purgeExpiredDemoRescues({ pool: db.pool, nats: nats.connection });

      expect(deleted).toBe(0);
      expect(await count('rescues')).toBe(2);
      expect(nats.published.filter(p => p.subject === DEMO_RESCUES_PURGED)).toEqual([]);
    });
  });

  describe('purgeDemoUsers', () => {
    it("removes a purged user's membership and invitations in a real rescue, and no one else's", async () => {
      const real = await insertRescue('hello@realrescue.org', 400);
      const demoUser = randomUUID();
      const realUser = randomUUID();
      await insertStaff(real, demoUser);
      await insertStaff(real, realUser);
      await insertInvitation(real, 'demo-abcde12345@example.com');
      await insertInvitation(real, 'person@example.org');

      const client = await db.pool.connect();
      try {
        await purgeDemoUsers(client, {
          userIds: [demoUser],
          emails: ['demo-abcde12345@example.com'],
        });
      } finally {
        client.release();
      }

      const staff = await db.pool.query<{ user_id: string }>('SELECT user_id FROM staff_members');
      expect(staff.rows.map(r => r.user_id)).toEqual([realUser]);
      const invites = await db.pool.query<{ email: string }>('SELECT email FROM invitations');
      expect(invites.rows.map(r => r.email)).toEqual(['person@example.org']);
    });

    it("removes a purged user's placement request replies and detaches requests they sent", async () => {
      const real = await insertRescue('hello@realrescue.org', 400);
      const demoUser = randomUUID();
      const realUser = randomUUID();
      const requestId = randomUUID();
      await db.pool.query(
        `INSERT INTO foster_requests (request_id, rescue_id, pet_id, message, species, size, needed_by, created_by)
         VALUES ($1, $2, $3, 'Who can take her?', 'cat', 'small', '2026-07-10', $4)`,
        [requestId, real, randomUUID(), demoUser]
      );
      for (const userId of [demoUser, realUser]) {
        await db.pool.query(
          `INSERT INTO foster_request_recipients (request_id, user_id) VALUES ($1, $2)`,
          [requestId, userId]
        );
        await db.pool.query(
          `INSERT INTO foster_request_responses (request_id, user_id, answer) VALUES ($1, $2, 'cannot')`,
          [requestId, userId]
        );
      }

      const client = await db.pool.connect();
      try {
        await purgeDemoUsers(client, { userIds: [demoUser], emails: [] });
      } finally {
        client.release();
      }

      const replies = await db.pool.query<{ user_id: string }>(
        'SELECT user_id FROM foster_request_responses'
      );
      expect(replies.rows.map(r => r.user_id)).toEqual([realUser]);
      const sent = await db.pool.query<{ created_by: string | null }>(
        'SELECT created_by FROM foster_requests'
      );
      expect(sent.rows[0]?.created_by).toBeNull();
    });
  });
});
