// Real-Postgres coverage for the reference request retention purge (#1936).
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestDatabase, makeNatsDouble, type TestDatabase } from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from '../grpc/adapter.js';
import { hashReferenceToken } from '../grpc/reference-request-tokens.js';
import {
  ANSWERED_TOKEN_RETENTION_DAYS,
  EXPIRED_REQUEST_RETENTION_DAYS,
  purgeReferenceRequests,
} from './reference-request-retention.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number): Date => new Date(Date.now() - days * DAY);

describe.skipIf(!process.env.DATABASE_URL)('reference request retention (real Postgres)', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase(DB_OPTIONS);
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });
  beforeEach(async () => {
    await db.pool.query(
      'TRUNCATE applications, application_reference_checks, event_outbox CASCADE'
    );
  });

  const seedRequest = async (opts: { expiredDaysAgo?: number; answeredDaysAgo?: number }) => {
    const applicationId = randomUUID();
    const requestId = randomUUID();
    await db.pool.query(
      `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status)
       VALUES ($1, $2, $3, $4, 'submitted')`,
      [applicationId, randomUUID(), randomUUID(), randomUUID()]
    );
    await db.pool.query(
      `INSERT INTO application_reference_checks (application_id, reference_id) VALUES ($1, 'ref-0')`,
      [applicationId]
    );
    const answeredAt = opts.answeredDaysAgo === undefined ? null : daysAgo(opts.answeredDaysAgo);
    await db.pool.query(
      `INSERT INTO application_reference_requests
         (request_id, application_id, reference_id, token_hash, sent_at, expires_at,
          responded_at, response)
       VALUES ($1, $2, 'ref-0', $3, now() - interval '90 days', $4, $5, $6::jsonb)`,
      [
        requestId,
        applicationId,
        hashReferenceToken(requestId),
        opts.expiredDaysAgo === undefined
          ? new Date(Date.now() + DAY)
          : daysAgo(opts.expiredDaysAgo),
        answeredAt,
        answeredAt === null ? null : JSON.stringify({ relationship: 'Friend' }),
      ]
    );
    return requestId;
  };

  const row = async (requestId: string) => {
    const { rows } = await db.pool.query<{ token_hash: string | null; response: unknown }>(
      `SELECT token_hash, response FROM application_reference_requests WHERE request_id = $1`,
      [requestId]
    );
    return rows[0];
  };

  it('deletes unanswered requests only after the expired grace period', async () => {
    const stale = await seedRequest({ expiredDaysAgo: EXPIRED_REQUEST_RETENTION_DAYS + 1 });
    const recentlyExpired = await seedRequest({ expiredDaysAgo: 1 });
    const live = await seedRequest({});
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };

    const result = await purgeReferenceRequests(deps, { batchSize: 10 });

    expect(result).toEqual({ deletedCount: 1, clearedCount: 0 });
    expect(await row(stale)).toBeUndefined();
    expect(await row(recentlyExpired)).toBeDefined();
    expect(await row(live)).toBeDefined();
  });

  it('clears the reminder link of an old answer along with the first link', async () => {
    const old = await seedRequest({ answeredDaysAgo: ANSWERED_TOKEN_RETENTION_DAYS + 1 });
    await db.pool.query(
      `UPDATE application_reference_requests SET reminder_token_hashes = ARRAY['a'] WHERE request_id = $1`,
      [old]
    );
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };

    await purgeReferenceRequests(deps, { batchSize: 10 });

    const { rows } = await db.pool.query<{ reminder_token_hashes: string[] | null }>(
      `SELECT reminder_token_hashes FROM application_reference_requests WHERE request_id = $1`,
      [old]
    );
    expect(rows[0].reminder_token_hashes).toBeNull();
  });

  it('clears the token of an old answer but keeps the answer itself', async () => {
    const old = await seedRequest({ answeredDaysAgo: ANSWERED_TOKEN_RETENTION_DAYS + 1 });
    const recent = await seedRequest({ answeredDaysAgo: 1 });
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };

    const result = await purgeReferenceRequests(deps, { batchSize: 10 });

    expect(result).toEqual({ deletedCount: 0, clearedCount: 1 });
    expect(await row(old)).toEqual({ token_hash: null, response: { relationship: 'Friend' } });
    expect((await row(recent)).token_hash).not.toBeNull();
  });

  it('keeps the answer of an answered request even once it has also expired', async () => {
    const answered = await seedRequest({
      expiredDaysAgo: EXPIRED_REQUEST_RETENTION_DAYS + 5,
      answeredDaysAgo: EXPIRED_REQUEST_RETENTION_DAYS + 10,
    });
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };

    await purgeReferenceRequests(deps, { batchSize: 10 });

    expect((await row(answered)).response).toEqual({ relationship: 'Friend' });
  });

  it('drains a backlog larger than one batch and publishes one summary', async () => {
    for (let i = 0; i < 5; i += 1) {
      await seedRequest({ expiredDaysAgo: EXPIRED_REQUEST_RETENTION_DAYS + 1 });
    }
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };

    const result = await purgeReferenceRequests(deps, { batchSize: 2 });

    expect(result.deletedCount).toBe(5);
    expect(
      nats.publishSpy.mock.calls.filter(([subject]) => subject === 'applications.actionTaken')
    ).toHaveLength(1);
  });

  it('publishes nothing when there is nothing to purge', async () => {
    await seedRequest({});
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };

    const result = await purgeReferenceRequests(deps, { batchSize: 10 });

    expect(result).toEqual({ deletedCount: 0, clearedCount: 0 });
    expect(nats.publishSpy).not.toHaveBeenCalled();
  });
});
