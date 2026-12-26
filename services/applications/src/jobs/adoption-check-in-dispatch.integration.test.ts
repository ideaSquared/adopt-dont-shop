// Real-Postgres coverage for the check-in dispatch job (#1907).
//
// adoption-check-in-dispatch.test.ts runs the job against a scripted mock
// client, which can't show which rows the SQL selects or what two replicas
// racing the same rows do. These tests seed the read model and check-in rows
// directly and run the job against a throwaway schema.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see
// docs/testing.md for how to run these locally and in CI.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestDatabase, makeNatsDouble, type TestDatabase } from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from '../grpc/adapter.js';
import { dispatchDueAdoptionCheckIns } from './adoption-check-in-dispatch.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

const OPTIONS = { batchSize: 200 } as const;

type Seed = {
  applicationStatus?: string;
  applicationDeleted?: boolean;
  dueDaysAgo: number;
};

// Inserts an application read-model row plus one check-in row; returns the check-in id.
const seedCheckIn = async (pool: HandlerDeps['pool'], seed: Seed): Promise<string> => {
  const applicationId = randomUUID();
  const checkInId = randomUUID();
  const adopterId = randomUUID();
  const rescueId = randomUUID();
  const petId = randomUUID();
  await pool.query(
    `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status, deleted_at)
     VALUES ($1, $2, $3, $4, $5::application_status, CASE WHEN $6 THEN now() END)`,
    [
      applicationId,
      adopterId,
      petId,
      rescueId,
      seed.applicationStatus ?? 'adopted',
      seed.applicationDeleted ?? false,
    ]
  );
  await pool.query(
    `INSERT INTO adoption_check_ins
       (check_in_id, application_id, adopter_id, rescue_id, pet_id, offset_days, due_at)
     VALUES ($1, $2, $3, $4, $5, 3, now() - ($6 || ' days')::interval)`,
    [checkInId, applicationId, adopterId, rescueId, petId, seed.dueDaysAgo]
  );
  return checkInId;
};

const sentAt = async (pool: HandlerDeps['pool'], checkInId: string): Promise<Date | null> => {
  const { rows } = await pool.query<{ sent_at: Date | null }>(
    `SELECT sent_at FROM adoption_check_ins WHERE check_in_id = $1`,
    [checkInId]
  );
  return rows[0]?.sent_at ?? null;
};

const publishedCheckInIds = (nats: ReturnType<typeof makeNatsDouble>): string[] =>
  nats.publishSpy.mock.calls
    .filter(([subject]) => subject === 'applications.checkInDue')
    .map(([, data]) => {
      const envelope = JSON.parse(new TextDecoder().decode(data as Uint8Array)) as {
        payload: { checkInId: string };
      };
      return envelope.payload.checkInId;
    });

describe.skipIf(!process.env.DATABASE_URL)('dispatchDueAdoptionCheckIns (real Postgres)', () => {
  // One migrated schema for the file: creating and migrating it per test took
  // most of each test's 10 s timeout and overran it on loaded CI runners.
  // The job scans every due check-in, so each test starts from empty tables.
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase(DB_OPTIONS);
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });
  beforeEach(async () => {
    await db.pool.query('TRUNCATE applications, adoption_check_ins, event_outbox CASCADE');
  });

  it('sends a due check-in, stamps it, and does not send it again on the next run', async () => {
    const { pool } = db;
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool, nats: nats.connection };
    const checkInId = await seedCheckIn(pool, { dueDaysAgo: 1 });

    const first = await dispatchDueAdoptionCheckIns(deps, OPTIONS);
    const second = await dispatchDueAdoptionCheckIns(deps, OPTIONS);

    expect(first.sentCount).toBe(1);
    expect(second.sentCount).toBe(0);
    expect(await sentAt(pool, checkInId)).not.toBeNull();
    expect(publishedCheckInIds(nats)).toEqual([checkInId]);
  });

  it('sends each due check-in exactly once when two replicas run the job at the same time', async () => {
    const { pool } = db;
    const replicaA = makeNatsDouble();
    const replicaB = makeNatsDouble();
    const seeded = await Promise.all(
      Array.from({ length: 25 }, () => seedCheckIn(pool, { dueDaysAgo: 1 }))
    );

    // Small batches so the two replicas interleave over several transactions.
    const [a, b] = await Promise.all([
      dispatchDueAdoptionCheckIns({ pool, nats: replicaA.connection }, { batchSize: 3 }),
      dispatchDueAdoptionCheckIns({ pool, nats: replicaB.connection }, { batchSize: 3 }),
    ]);

    expect(a.sentCount + b.sentCount).toBe(seeded.length);
    const published = [...publishedCheckInIds(replicaA), ...publishedCheckInIds(replicaB)];
    expect(published).toHaveLength(seeded.length);
    expect(new Set(published)).toEqual(new Set(seeded));
  });

  it('does not send a check-in that is not yet due', async () => {
    const { pool } = db;
    const nats = makeNatsDouble();
    const checkInId = await seedCheckIn(pool, { dueDaysAgo: -2 });

    const res = await dispatchDueAdoptionCheckIns({ pool, nats: nats.connection }, OPTIONS);

    expect(res.sentCount).toBe(0);
    expect(await sentAt(pool, checkInId)).toBeNull();
  });

  it.each([
    ['the application is withdrawn', { applicationStatus: 'withdrawn' }],
    ['the application is deleted', { applicationDeleted: true }],
  ])('does not send a due check-in when %s', async (_label, seed) => {
    const { pool } = db;
    const nats = makeNatsDouble();
    const checkInId = await seedCheckIn(pool, { dueDaysAgo: 1, ...seed });

    const res = await dispatchDueAdoptionCheckIns({ pool, nats: nats.connection }, OPTIONS);

    expect(res.sentCount).toBe(0);
    expect(await sentAt(pool, checkInId)).toBeNull();
    expect(publishedCheckInIds(nats)).toEqual([]);
  });
});
