// Real-Postgres coverage for the adopter check-in handlers (#1908): which rows count as
// pending and the once-only answer. GDPR erasure of the answers is covered in
// gdpr/erase.test.ts.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { APPLICATIONS_UPDATE, APPLICATIONS_VIEW, type UserId } from '@adopt-dont-shop/lib.types';
import {
  createTestDatabase,
  makeNatsDouble,
  testPrincipal,
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import { listMyPendingCheckIns, respondToCheckIn } from './check-in-response-handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

type Seed = {
  adopterId: string;
  sent?: boolean;
  respondedMood?: string;
  applicationStatus?: string;
  applicationDeleted?: boolean;
  offsetDays?: number;
};

// Inserts an application read-model row plus one check-in row; returns the check-in id.
const seedCheckIn = async (pool: HandlerDeps['pool'], seed: Seed): Promise<string> => {
  const applicationId = randomUUID();
  const checkInId = randomUUID();
  await pool.query(
    `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status, deleted_at)
     VALUES ($1, $2, $3, $4, $5::application_status, CASE WHEN $6 THEN now() END)`,
    [
      applicationId,
      seed.adopterId,
      randomUUID(),
      randomUUID(),
      seed.applicationStatus ?? 'adopted',
      seed.applicationDeleted ?? false,
    ]
  );
  await pool.query(
    `INSERT INTO adoption_check_ins
       (check_in_id, application_id, adopter_id, rescue_id, pet_id, offset_days, due_at,
        sent_at, responded_at, mood)
     SELECT $1, application_id, user_id, rescue_id, pet_id, $2, now() - interval '1 day',
            CASE WHEN $3 THEN now() END,
            CASE WHEN $4::text IS NOT NULL THEN now() END, $4
       FROM applications WHERE application_id = $5`,
    [checkInId, seed.offsetDays ?? 3, seed.sent ?? true, seed.respondedMood ?? null, applicationId]
  );
  return checkInId;
};

const adopter = (userId: string) =>
  testPrincipal({
    userId: userId as UserId,
    roles: ['adopter'],
    permissions: [APPLICATIONS_VIEW, APPLICATIONS_UPDATE],
  });

describe.skipIf(!process.env.DATABASE_URL)('adopter check-ins (real Postgres)', () => {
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

  const depsFor = () => {
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };
    return { deps, nats };
  };

  it("lists only the caller's sent, unanswered check-ins on adopted applications", async () => {
    const me = randomUUID();
    const pending = await seedCheckIn(db.pool, { adopterId: me });
    await seedCheckIn(db.pool, { adopterId: me, sent: false });
    await seedCheckIn(db.pool, { adopterId: me, respondedMood: 'going_well' });
    await seedCheckIn(db.pool, { adopterId: me, applicationStatus: 'withdrawn' });
    await seedCheckIn(db.pool, { adopterId: me, applicationDeleted: true });
    await seedCheckIn(db.pool, { adopterId: randomUUID() });

    const res = await listMyPendingCheckIns(depsFor().deps, adopter(me), {});

    expect(res.checkIns.map(c => c.checkInId)).toEqual([pending]);
  });

  it('records an answer once and drops the check-in from the pending list', async () => {
    const me = randomUUID();
    const checkInId = await seedCheckIn(db.pool, { adopterId: me });
    const { deps, nats } = depsFor();

    const res = await respondToCheckIn(deps, adopter(me), {
      checkInId,
      mood: 'struggling',
      note: 'Barking at night',
    });

    expect(res.checkIn?.mood).toBe('struggling');
    const { rows } = await db.pool.query<{ mood: string; note: string; responded_at: Date }>(
      `SELECT mood, note, responded_at FROM adoption_check_ins WHERE check_in_id = $1`,
      [checkInId]
    );
    expect(rows[0]).toMatchObject({ mood: 'struggling', note: 'Barking at night' });
    expect(rows[0].responded_at).not.toBeNull();
    expect(nats.publishSpy.mock.calls.map(([subject]) => subject)).toContain(
      'applications.checkInStruggling'
    );

    await expect(
      respondToCheckIn(deps, adopter(me), { checkInId, mood: 'going_well' })
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    const pending = await listMyPendingCheckIns(deps, adopter(me), {});
    expect(pending.checkIns).toEqual([]);
  });

  it('does not let another adopter answer, and leaves the row untouched', async () => {
    const owner = randomUUID();
    const checkInId = await seedCheckIn(db.pool, { adopterId: owner });

    await expect(
      respondToCheckIn(depsFor().deps, adopter(randomUUID()), { checkInId, mood: 'going_well' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const { rows } = await db.pool.query<{ responded_at: Date | null }>(
      `SELECT responded_at FROM adoption_check_ins WHERE check_in_id = $1`,
      [checkInId]
    );
    expect(rows[0].responded_at).toBeNull();
  });

  it('lets exactly one of two simultaneous answers through', async () => {
    const me = randomUUID();
    const checkInId = await seedCheckIn(db.pool, { adopterId: me });

    const results = await Promise.allSettled([
      respondToCheckIn(depsFor().deps, adopter(me), { checkInId, mood: 'going_well' }),
      respondToCheckIn(depsFor().deps, adopter(me), { checkInId, mood: 'struggling' }),
    ]);

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(r => r.status === 'rejected')).toHaveLength(1);
  });
});
