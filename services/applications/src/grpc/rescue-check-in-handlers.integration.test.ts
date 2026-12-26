// Real-Postgres coverage for the rescue check-in list (#1909): which rows a rescue's staff see,
// the needs-attention (struggling) filter, ordering and paging.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { APPLICATIONS_VIEW, type RescueId, type UserId } from '@adopt-dont-shop/lib.types';
import {
  createTestDatabase,
  makeNatsDouble,
  testPrincipal,
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import { listCheckIns } from './rescue-check-in-handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

type Seed = {
  rescueId: string;
  sent?: boolean;
  respondedMood?: string;
  note?: string;
  applicationDeleted?: boolean;
  // Minutes before now the check-in was answered (or sent, when unanswered).
  minutesAgo?: number;
};

// Inserts an adopted application plus one check-in row; returns the check-in id.
const seedCheckIn = async (pool: HandlerDeps['pool'], seed: Seed): Promise<string> => {
  const applicationId = randomUUID();
  const checkInId = randomUUID();
  await pool.query(
    `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status, deleted_at)
     VALUES ($1, $2, $3, $4, 'adopted', CASE WHEN $5 THEN now() END)`,
    [applicationId, randomUUID(), randomUUID(), seed.rescueId, seed.applicationDeleted ?? false]
  );
  await pool.query(
    `INSERT INTO adoption_check_ins
       (check_in_id, application_id, adopter_id, rescue_id, pet_id, offset_days, due_at,
        sent_at, responded_at, mood, note)
     SELECT $1, application_id, user_id, rescue_id, pet_id, 3, now() - interval '1 day',
            CASE WHEN $2 THEN now() - make_interval(mins => $3) END,
            CASE WHEN $4::text IS NOT NULL THEN now() - make_interval(mins => $3) END, $4, $5
       FROM applications WHERE application_id = $6`,
    [
      checkInId,
      seed.sent ?? true,
      seed.minutesAgo ?? 0,
      seed.respondedMood ?? null,
      seed.note ?? null,
      applicationId,
    ]
  );
  return checkInId;
};

// UserId and RescueId are branded strings with no runtime form, so casts are the only way to build them.
const staffOf = (rescueId: string) =>
  testPrincipal({
    userId: randomUUID() as UserId,
    roles: ['rescue_staff'],
    permissions: [APPLICATIONS_VIEW],
    rescueId: rescueId as RescueId,
  });

describe.skipIf(!process.env.DATABASE_URL)('rescue check-in list (real Postgres)', () => {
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

  const deps = (): HandlerDeps => ({ pool: db.pool, nats: makeNatsDouble().connection });
  const request = (rescueId: string, overrides = {}) => ({
    rescueId,
    needsAttentionOnly: false,
    page: 0,
    limit: 0,
    ...overrides,
  });

  it("lists only the rescue's sent check-ins on live applications, latest activity first", async () => {
    const rescueId = randomUUID();
    const older = await seedCheckIn(db.pool, { rescueId, minutesAgo: 60 });
    const newer = await seedCheckIn(db.pool, {
      rescueId,
      respondedMood: 'going_well',
      note: 'Settling in well',
      minutesAgo: 5,
    });
    await seedCheckIn(db.pool, { rescueId, sent: false });
    await seedCheckIn(db.pool, { rescueId, applicationDeleted: true });
    await seedCheckIn(db.pool, { rescueId: randomUUID(), respondedMood: 'struggling' });

    const res = await listCheckIns(deps(), staffOf(rescueId), request(rescueId));

    expect(res.checkIns.map(c => c.checkInId)).toEqual([newer, older]);
    expect(res.checkIns[0]).toMatchObject({ mood: 'going_well', note: 'Settling in well' });
    expect(res.total).toBe(2);
  });

  it('narrows to struggling answers when asked for those needing attention', async () => {
    const rescueId = randomUUID();
    const flagged = await seedCheckIn(db.pool, { rescueId, respondedMood: 'struggling' });
    await seedCheckIn(db.pool, { rescueId, respondedMood: 'some_challenges' });
    await seedCheckIn(db.pool, { rescueId });

    const res = await listCheckIns(
      deps(),
      staffOf(rescueId),
      request(rescueId, { needsAttentionOnly: true })
    );

    expect(res.checkIns.map(c => c.checkInId)).toEqual([flagged]);
    expect(res.total).toBe(1);
  });

  it('pages through the list and keeps the full total', async () => {
    const rescueId = randomUUID();
    const ids: string[] = [];
    for (const minutesAgo of [1, 2, 3]) {
      ids.push(await seedCheckIn(db.pool, { rescueId, minutesAgo }));
    }

    const res = await listCheckIns(
      deps(),
      staffOf(rescueId),
      request(rescueId, { page: 2, limit: 2 })
    );

    expect(res.checkIns.map(c => c.checkInId)).toEqual([ids[2]]);
    expect(res.total).toBe(3);
  });
});
