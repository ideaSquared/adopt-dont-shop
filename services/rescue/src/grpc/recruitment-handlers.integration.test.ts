// Real-Postgres coverage for what the client rescue page reads before showing the
// "Foster" / "Volunteer" calls to action (#1921): whether the rescue accepts each
// kind, and the signed-in user's own applications.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import type { UserId } from '@adopt-dont-shop/lib.types';
import { RescueV1 } from '@adopt-dont-shop/proto';
import { makeNatsDouble, type TestDatabase } from '@adopt-dont-shop/test-utils';

import { createExclusiveTestDatabase } from '../test-support/exclusive-test-database.js';

import { getRescue, type HandlerDeps } from './handlers.js';
import { listMyRecruitmentApplications } from './recruitment-handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const SETUP_TIMEOUT_MS = 120_000;
let db: TestDatabase;

const asUser = (userId: string): Principal => ({
  userId: userId as UserId,
  roles: ['adopter'],
  permissions: [],
});

const deps = (): HandlerDeps =>
  ({ pool: db.pool, nats: makeNatsDouble().connection }) as unknown as HandlerDeps;

const insertRescue = async (acceptsFoster: boolean, acceptsVolunteer: boolean): Promise<string> => {
  const rescueId = randomUUID();
  await db.pool.query(
    `INSERT INTO rescues (rescue_id, name, email, address, city, zip_code, contact_person, status,
       accepts_foster_applications, accepts_volunteer_applications)
     VALUES ($1, $2, $3, '1 High St', 'London', 'SW1A 1AA', 'Alex', 'verified', $4, $5)`,
    [rescueId, `Rescue ${rescueId}`, `${rescueId}@example.com`, acceptsFoster, acceptsVolunteer]
  );
  return rescueId;
};

const insertApplication = async (
  rescueId: string,
  userId: string,
  kind: 'foster' | 'volunteer'
): Promise<string> => {
  const applicationId = randomUUID();
  await db.pool.query(
    `INSERT INTO recruitment_applications (application_id, rescue_id, user_id, kind, answers)
     VALUES ($1, $2, $3, $4, '{}')`,
    [applicationId, rescueId, userId, kind]
  );
  return applicationId;
};

describe.skipIf(!process.env.DATABASE_URL)('recruitment applications on the rescue page', () => {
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
    await db.pool.query('TRUNCATE rescues, event_outbox CASCADE');
  });

  it('shows a logged-out visitor which kinds of application a rescue accepts', async () => {
    const rescueId = await insertRescue(true, false);

    const res = await getRescue(deps(), null, { rescueId });

    expect(res.rescue?.acceptsFosterApplications).toBe(true);
    expect(res.rescue?.acceptsVolunteerApplications).toBe(false);
  });

  it("lists only the caller's own applications, optionally for one rescue", async () => {
    const rescueA = await insertRescue(true, true);
    const rescueB = await insertRescue(true, true);
    const me = randomUUID();
    const someoneElse = randomUUID();
    const mineAtA = await insertApplication(rescueA, me, 'foster');
    const mineAtB = await insertApplication(rescueB, me, 'volunteer');
    await insertApplication(rescueA, someoneElse, 'volunteer');

    const all = await listMyRecruitmentApplications(deps(), asUser(me), {});
    expect(all.applications.map(a => a.applicationId).sort()).toEqual([mineAtA, mineAtB].sort());

    const atA = await listMyRecruitmentApplications(deps(), asUser(me), { rescueId: rescueA });
    expect(atA.applications).toHaveLength(1);
    expect(atA.applications[0]).toMatchObject({
      applicationId: mineAtA,
      kind: RescueV1.RecruitmentKind.RECRUITMENT_KIND_FOSTER,
      status: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_SUBMITTED,
    });
  });
});
