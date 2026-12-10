// Real-Postgres coverage for the rescue.fosterRequestSent subscriber (#1925): one in-app
// notification per recipient with the new foster_request type (migration 012), a redelivered
// event creating nothing twice, and the recipient's preferences deciding the email.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { NatsConnection } from 'nats';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTestDatabase, makeNatsDouble, type TestDatabase } from '@adopt-dont-shop/test-utils';

import { loadNotificationPrefs, shouldDeliver } from '../preferences-gate.js';

import { registerSubscribers } from './subscribers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const SETUP_TIMEOUT_MS = 120_000;
let db: TestDatabase;

const logger = {
  info: () => undefined,
  error: () => undefined,
  warn: () => undefined,
  debug: () => undefined,
  silly: () => undefined,
} as unknown as Parameters<typeof registerSubscribers>[0]['logger'];

// A NATS stub whose durable consumer for rescue.fosterRequestSent replays `messages`, so the same
// event can be delivered twice (a JetStream redelivery) through the real subscribe() loop.
const deliver = (messages: { id: string; payload: unknown }[]): NatsConnection => {
  const durableToSubject = new Map<string, string>();
  const encoder = new TextEncoder();
  const jsm = {
    consumers: {
      add: vi.fn(async (_s: string, cfg: { durable_name?: string; filter_subject?: string }) => {
        if (cfg.durable_name && cfg.filter_subject) {
          durableToSubject.set(cfg.durable_name, cfg.filter_subject);
        }
        return cfg;
      }),
    },
  };
  const js = {
    consumers: {
      get: vi.fn(async (_s: string, durable: string) => ({
        consume: vi.fn(async () => {
          const subject = durableToSubject.get(durable) ?? '';
          const delivered =
            subject === 'rescue.fosterRequestSent'
              ? messages.map(m => ({
                  subject,
                  data: encoder.encode(
                    JSON.stringify({
                      id: m.id,
                      occurredAt: '2026-07-01T10:00:00Z',
                      payload: m.payload,
                    })
                  ),
                  ack: vi.fn(),
                  nak: vi.fn(),
                  term: vi.fn(),
                }))
              : [];
          return {
            async *[Symbol.asyncIterator]() {
              for (const m of delivered) {
                yield m;
              }
            },
            close: vi.fn(),
          };
        }),
      })),
    },
  };
  return {
    jetstreamManager: vi.fn(async () => jsm),
    jetstream: vi.fn(() => js),
    isClosed: () => false,
  } as unknown as NatsConnection;
};

// The subscriber works through real database round trips, so wait for the expected number of
// notifications to land (then a beat longer, so a wrongly created duplicate would show up too).
const settle = async (expectedRows: number): Promise<void> => {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const { rows } = await db.pool.query<{ n: string }>(
      'SELECT count(*) AS n FROM notifications.notifications'
    );
    if (Number(rows[0]?.n) >= expectedRows) {
      break;
    }
    await new Promise(r => setTimeout(r, 25));
  }
  await new Promise(r => setTimeout(r, 200));
};

const rowsFor = async (userId: string) =>
  (
    await db.pool.query<{ type: string; channel: string; title: string; data: unknown }>(
      `SELECT type, channel, title, data FROM notifications.notifications WHERE user_id = $1`,
      [userId]
    )
  ).rows;

describe.skipIf(!process.env.DATABASE_URL)('rescue.fosterRequestSent subscriber', () => {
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

  beforeEach(async () => {
    await db.pool.query('TRUNCATE notifications.notifications, notifications.processed_events');
    await db.pool.query('TRUNCATE notifications.user_notification_prefs');
  });

  const event = (recipientUserIds: string[]) => ({
    id: `evt-${randomUUID()}`,
    payload: {
      requestId: randomUUID(),
      rescueId: randomUUID(),
      petId: randomUUID(),
      species: 'cat',
      size: 'small',
      neededBy: '2026-07-10',
      recipientUserIds,
      sentAt: '2026-07-01T10:00:00Z',
    },
  });

  const run = async (messages: ReturnType<typeof event>[], expectedRows: number) => {
    registerSubscribers({
      nats: deliver(messages),
      deps: { pool: db.pool, nats: makeNatsDouble().connection },
      logger,
    });
    await settle(expectedRows);
  };

  it('writes one foster_request notification per recipient and nothing for anyone else', async () => {
    const [first, second, bystander] = [randomUUID(), randomUUID(), randomUUID()];

    await run([event([first, second])], 2);

    for (const userId of [first, second]) {
      const rows = await rowsFor(userId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        type: 'foster_request',
        channel: 'in_app',
        title: 'Can you foster?',
      });
    }
    expect(await rowsFor(bystander)).toHaveLength(0);
  });

  it('creates nothing twice when the event is redelivered', async () => {
    const [first, second] = [randomUUID(), randomUUID()];
    const sent = event([first, second]);

    await run([sent, sent], 2);

    expect(await rowsFor(first)).toHaveLength(1);
    expect(await rowsFor(second)).toHaveLength(1);
  });

  it('always writes the in-app row, and lets the foster’s preferences decide the email', async () => {
    const [open, muted, noEmail] = [randomUUID(), randomUUID(), randomUUID()];
    await db.pool.query(
      `INSERT INTO notifications.user_notification_prefs (user_id, rescue_updates) VALUES ($1, false)`,
      [muted]
    );
    await db.pool.query(
      `INSERT INTO notifications.user_notification_prefs (user_id, email_enabled) VALUES ($1, false)`,
      [noEmail]
    );

    await run([event([open, muted, noEmail])], 3);

    const emails = await Promise.all(
      [open, muted, noEmail].map(async userId => {
        expect(await rowsFor(userId)).toHaveLength(1);
        const prefs = await loadNotificationPrefs(db.pool, userId);
        return shouldDeliver(prefs, { type: 'foster_request', channel: 'email', now: new Date() });
      })
    );
    expect(emails).toEqual([true, false, false]);
  });
});
