// Real-Postgres coverage for foster profiles (#1923): created by approving a
// foster application, self-service availability, staff filtering by species,
// size and date window, and GDPR erasure.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import type { Permission, RescueId, UserId } from '@adopt-dont-shop/lib.types';
import { RescueV1 } from '@adopt-dont-shop/proto';
import { makeNatsDouble, type TestDatabase } from '@adopt-dont-shop/test-utils';

import { eraseRescue } from '../gdpr/erase.js';
import { createExclusiveTestDatabase } from '../test-support/exclusive-test-database.js';

import {
  getMyFosterProfile,
  listFosterProfiles,
  updateMyFosterProfile,
} from './foster-profile-handlers.js';
import type { HandlerDeps } from './handlers.js';
import { decideRecruitmentApplication } from './recruitment-handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const SETUP_TIMEOUT_MS = 120_000;
let db: TestDatabase;

const staffFor = (rescueId: string): Principal => ({
  userId: randomUUID() as UserId,
  roles: ['rescue_staff'],
  permissions: ['foster.read' as Permission, 'foster.update' as Permission],
  rescueId: rescueId as RescueId,
});
const asUser = (userId: string): Principal => ({
  userId: userId as UserId,
  roles: ['adopter'],
  permissions: [],
});

const deps = (): HandlerDeps =>
  ({ pool: db.pool, nats: makeNatsDouble().connection }) as unknown as HandlerDeps;

const insertRescue = async (): Promise<string> => {
  const rescueId = randomUUID();
  await db.pool.query(
    `INSERT INTO rescues (rescue_id, name, email, address, city, zip_code, contact_person)
     VALUES ($1, $2, $3, '1 High St', 'London', 'SW1A 1AA', 'Alex')`,
    [rescueId, `Rescue ${rescueId}`, `${rescueId}@example.com`]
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
     VALUES ($1, $2, $3, $4, $5)`,
    [applicationId, rescueId, userId, kind, JSON.stringify({ speciesComfort: ['cat', 'rabbit'] })]
  );
  return applicationId;
};

const approve = (staff: Principal, applicationId: string) =>
  decideRecruitmentApplication(deps(), staff, {
    applicationId,
    decision: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_APPROVED,
  });

const AVAILABLE = RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_AVAILABLE;
const PAUSED = RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_PAUSED;

const setAvailability = (
  userId: string,
  rescueId: string,
  overrides: Partial<RescueV1.UpdateMyFosterProfileRequest> = {}
) =>
  updateMyFosterProfile(deps(), asUser(userId), {
    rescueId,
    status: AVAILABLE,
    capacity: 2,
    species: ['cat'],
    sizes: ['small'],
    contactable: true,
    ...overrides,
  });

const list = (
  staff: Principal,
  rescueId: string,
  overrides: Partial<RescueV1.ListFosterProfilesRequest> = {}
) =>
  listFosterProfiles(deps(), staff, {
    rescueId,
    statusFilter: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_UNSPECIFIED,
    speciesFilter: '',
    sizeFilter: '',
    withCapacity: false,
    ...overrides,
  });

describe.skipIf(!process.env.DATABASE_URL)('foster profiles', () => {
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

  it('only an approved foster has a profile, starting paused with their stated species', async () => {
    const rescueId = await insertRescue();
    const staff = staffFor(rescueId);
    const foster = randomUUID();
    const volunteer = randomUUID();
    const stranger = randomUUID();

    await approve(staff, await insertApplication(rescueId, foster, 'foster'));
    await approve(staff, await insertApplication(rescueId, volunteer, 'volunteer'));

    const mine = await getMyFosterProfile(deps(), asUser(foster), { rescueId });
    expect(mine.profile).toMatchObject({
      status: PAUSED,
      capacity: 0,
      species: ['cat', 'rabbit'],
      contactable: true,
    });
    for (const userId of [volunteer, stranger]) {
      await expect(getMyFosterProfile(deps(), asUser(userId), { rescueId })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await expect(setAvailability(userId, rescueId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
  });

  it('lets a foster set availability, then pause it, without touching anyone else', async () => {
    const rescueId = await insertRescue();
    const staff = staffFor(rescueId);
    const foster = randomUUID();
    const other = randomUUID();
    await approve(staff, await insertApplication(rescueId, foster, 'foster'));
    await approve(staff, await insertApplication(rescueId, other, 'foster'));

    const set = await setAvailability(foster, rescueId, {
      availableFrom: '2026-07-01',
      availableUntil: '2026-09-30',
      notes: 'Spare room.',
    });
    expect(set.profile).toMatchObject({
      status: AVAILABLE,
      capacity: 2,
      availableFrom: '2026-07-01',
      availableUntil: '2026-09-30',
      notes: 'Spare room.',
    });

    const paused = await setAvailability(foster, rescueId, { status: PAUSED });
    expect(paused.profile?.status).toBe(PAUSED);
    const untouched = await getMyFosterProfile(deps(), asUser(other), { rescueId });
    expect(untouched.profile).toMatchObject({ status: PAUSED, capacity: 0 });
  });

  it('lets staff filter by species, size, capacity and date window, within their own rescue', async () => {
    const rescueId = await insertRescue();
    const otherRescueId = await insertRescue();
    const staff = staffFor(rescueId);
    const catSmall = randomUUID();
    const dogLarge = randomUUID();
    const openEnded = randomUUID();
    const fromAugust = randomUUID();
    for (const [userId, rid] of [
      [catSmall, rescueId],
      [dogLarge, rescueId],
      [openEnded, rescueId],
      [fromAugust, rescueId],
      [randomUUID(), otherRescueId],
    ]) {
      await approve(staffFor(rid), await insertApplication(rid, userId, 'foster'));
    }
    await setAvailability(catSmall, rescueId, {
      species: ['cat'],
      sizes: ['small'],
      availableFrom: '2026-07-01',
      availableUntil: '2026-07-31',
    });
    await setAvailability(dogLarge, rescueId, { species: ['dog'], sizes: ['large'], capacity: 0 });
    await setAvailability(openEnded, rescueId, { species: ['cat', 'dog'], sizes: ['small'] });
    await setAvailability(fromAugust, rescueId, {
      species: ['cat'],
      sizes: ['small'],
      availableFrom: '2026-08-01',
    });

    const ids = async (overrides: Partial<RescueV1.ListFosterProfilesRequest>) =>
      (await list(staff, rescueId, overrides)).profiles.map(p => p.userId).sort();

    expect(await ids({})).toEqual([catSmall, dogLarge, openEnded, fromAugust].sort());
    expect(await ids({ speciesFilter: 'dog' })).toEqual([dogLarge, openEnded].sort());
    expect(await ids({ sizeFilter: 'large' })).toEqual([dogLarge]);
    expect(await ids({ withCapacity: true })).toEqual([catSmall, openEnded, fromAugust].sort());
    expect(await ids({ windowStart: '2026-07-10', windowEnd: '2026-07-20' })).toEqual(
      [catSmall, dogLarge, openEnded].sort()
    );
    // A window running past catSmall's end date drops them.
    expect(await ids({ windowStart: '2026-07-25', windowEnd: '2026-08-05' })).toEqual(
      [dogLarge, openEnded].sort()
    );
    expect(
      await ids({
        speciesFilter: 'cat',
        sizeFilter: 'small',
        withCapacity: true,
        windowStart: '2026-07-10',
        windowEnd: '2026-07-20',
      })
    ).toEqual([catSmall, openEnded].sort());
  });

  it('refuses to list another rescue to its staff', async () => {
    const rescueId = await insertRescue();
    const otherRescueId = await insertRescue();

    await expect(list(staffFor(otherRescueId), rescueId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('is removed by GDPR erasure of the foster, and only theirs', async () => {
    const rescueId = await insertRescue();
    const staff = staffFor(rescueId);
    const erased = randomUUID();
    const kept = randomUUID();
    await approve(staff, await insertApplication(rescueId, erased, 'foster'));
    await approve(staff, await insertApplication(rescueId, kept, 'foster'));

    const client = await db.pool.connect();
    try {
      await eraseRescue(client, {
        userId: erased,
        correlationId: 'corr-1',
        requestedAt: '2026-06-15T00:00:00Z',
      });
    } finally {
      client.release();
    }

    const remaining = await list(staff, rescueId);
    expect(remaining.profiles.map(p => p.userId)).toEqual([kept]);
  });
});
