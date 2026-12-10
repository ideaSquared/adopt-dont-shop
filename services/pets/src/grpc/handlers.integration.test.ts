// Real-Postgres coverage for the pets handlers.
//
// handlers.test.ts runs the handlers against a mocked pool, which can't see
// what Postgres does with the SQL:
//   - updatePetStatus writes the same status parameter to the pet_status enum
//     column and compares it with text literals in the CASE arms, and
//     Postgres rejects the statement outright (42P08) unless the parameter
//     has one explicit type.
//   - createPet / updatePet resolve a breed NAME against pets.breeds (the
//     species enum comparison, the case-insensitive match, the unique
//     (species, name) index).
//
// Every test here shares one schema with the exact name `pets` (see
// createTestDatabase below), so nothing else may use that schema at the same
// time (it would hit "schema already exists", or drop the schema under these
// tests). Vitest runs separate files in parallel but the tests inside one
// file in order, which is why they all live in this single file. Do not split
// them into several *.integration files.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see
// docs/testing.md for how to run these locally and in CI.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Permission, RescueId, UserId } from '@adopt-dont-shop/lib.types';
import { PetsV1, RescueV1 } from '@adopt-dont-shop/proto';
import {
  createTestDatabase,
  makeNatsDouble,
  testPrincipal,
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';

import {
  createPet,
  deletePet,
  getAdoptionImpact,
  getSimilarPets,
  updatePet,
  updatePetStatus,
  type HandlerDeps,
} from './handlers.js';
import type { RescueClient } from './rescue-client.js';
import { prunePetViews } from '../jobs/prune-pet-views.js';
import { getViewsToday, recordPetView } from './view-handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

// randomUUID() returns a plain string; UserId / RescueId are branded strings
// with no runtime representation, so a cast is the only way to construct one.
const RESCUE_ID = randomUUID() as RescueId;
const STAFF = testPrincipal({
  userId: randomUUID() as UserId,
  roles: ['rescue_staff'],
  permissions: ['pets.create' as Permission, 'pets.update' as Permission],
  rescueId: RESCUE_ID,
});

// The rescue service is out of scope here: a verified rescue whose only staff
// member is STAFF.
const RESCUE_CLIENT: RescueClient = {
  getRescue: async () => ({ rescue: undefined }),
  listStaffMembers: async () => ({
    staffMembers: [RescueV1.StaffMember.fromPartial({ userId: STAFF.userId, rescueId: RESCUE_ID })],
  }),
  close: () => undefined,
};

const DB_OPTIONS = {
  schemaPrefix: 'pets',
  exactSchemaName: true,
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

// Creating the schema and running every migration is most of the cost of a
// test here, so it happens once for the file rather than once per test: per
// test, it pushed the slower tests past Vitest's 10 s timeout on a loaded CI
// runner, and a timed-out test left the `pets` schema behind for the next
// one. Each test instead starts with no pets (nor anything that references
// one) and an empty outbox; the breeds reference data the migrations seed is
// kept. Vitest skips these hooks when every suite below is skipped.
let db: TestDatabase;

// Migrating once is still the slow step, and Vitest's hooks share the 10 s
// default of the tests, so give setup and teardown room on a loaded runner.
const SETUP_TIMEOUT_MS = 120_000;

beforeAll(async () => {
  db = await createTestDatabase(DB_OPTIONS);
}, SETUP_TIMEOUT_MS);

afterAll(async () => {
  await db?.drop();
}, SETUP_TIMEOUT_MS);

beforeEach(async () => {
  await db.pool.query('TRUNCATE pets.pets, pets.event_outbox CASCADE');
});

const insertAvailablePet = async (pool: HandlerDeps['pool']): Promise<string> => {
  const petId = randomUUID();
  await pool.query(
    `INSERT INTO pets.pets (pet_id, name, rescue_id, type, status, available_since)
     VALUES ($1, 'Buddy', $2, 'dog', 'available', now() - interval '30 days')`,
    [petId, RESCUE_ID]
  );
  return petId;
};

const moveTo = (deps: HandlerDeps, petId: string, toStatus: PetsV1.PetStatus) =>
  updatePetStatus(deps, STAFF, { petId, toStatus, reason: 'test' });

describe.skipIf(!process.env.DATABASE_URL)('updatePetStatus (real Postgres)', () => {
  it('moves a pet to pending and logs the transition', async () => {
    const { pool } = db;
    const deps: HandlerDeps = {
      pool,
      nats: makeNatsDouble().connection,
      rescueClient: RESCUE_CLIENT,
    };
    const petId = await insertAvailablePet(pool);

    const res = await moveTo(deps, petId, PetsV1.PetStatus.PET_STATUS_PENDING);

    expect(res.pet?.status).toBe(PetsV1.PetStatus.PET_STATUS_PENDING);
    const transitions = await pool.query<{ from_status: string; to_status: string }>(
      `SELECT from_status, to_status FROM pets.pet_status_transitions WHERE pet_id = $1`,
      [petId]
    );
    expect(transitions.rows).toEqual([{ from_status: 'available', to_status: 'pending' }]);
  });

  it('stamps adopted_date when the pet is adopted', async () => {
    const { pool } = db;
    const deps: HandlerDeps = {
      pool,
      nats: makeNatsDouble().connection,
      rescueClient: RESCUE_CLIENT,
    };
    const petId = await insertAvailablePet(pool);

    await moveTo(deps, petId, PetsV1.PetStatus.PET_STATUS_PENDING);
    await moveTo(deps, petId, PetsV1.PetStatus.PET_STATUS_ADOPTED);

    const { rows } = await pool.query<{ status: string; adopted_date: Date | null }>(
      `SELECT status, adopted_date FROM pets.pets WHERE pet_id = $1`,
      [petId]
    );
    expect(rows[0].status).toBe('adopted');
    expect(rows[0].adopted_date).not.toBeNull();
  });

  it('restamps available_since when a pet becomes available again', async () => {
    const { pool } = db;
    const deps: HandlerDeps = {
      pool,
      nats: makeNatsDouble().connection,
      rescueClient: RESCUE_CLIENT,
    };
    const petId = await insertAvailablePet(pool);

    await moveTo(deps, petId, PetsV1.PetStatus.PET_STATUS_PENDING);
    await moveTo(deps, petId, PetsV1.PetStatus.PET_STATUS_AVAILABLE);

    const { rows } = await pool.query<{ recent: boolean }>(
      `SELECT available_since > now() - interval '1 minute' AS recent
         FROM pets.pets WHERE pet_id = $1`,
      [petId]
    );
    expect(rows[0].recent).toBe(true);
  });
});

const ADOPTER = testPrincipal({
  userId: randomUUID() as UserId,
  roles: ['adopter'],
  permissions: ['pets.read' as Permission],
});

describe.skipIf(!process.env.DATABASE_URL)('plan limit on active pets (real Postgres)', () => {
  const FREE_PLAN_PET_LIMIT = 25;
  const NEW_PET = {
    name: 'Rex',
    rescueId: RESCUE_ID,
    type: PetsV1.PetType.PET_TYPE_DOG,
    gender: PetsV1.PetGender.PET_GENDER_MALE,
    size: PetsV1.PetSize.PET_SIZE_LARGE,
    ageGroup: PetsV1.PetAgeGroup.PET_AGE_GROUP_ADULT,
    specialNeeds: false,
    houseTrained: true,
    temperamentJson: '[]',
    tagsJson: '[]',
    extraJson: '{}',
  };
  const depsFor = (pool: HandlerDeps['pool']): HandlerDeps => ({
    pool,
    nats: makeNatsDouble().connection,
    rescueClient: RESCUE_CLIENT,
  });
  const fillFreePlan = (pool: HandlerDeps['pool']) =>
    Promise.all(Array.from({ length: FREE_PLAN_PET_LIMIT }, () => insertAvailablePet(pool)));

  it('refuses a new pet for a full free rescue, then accepts it once a pet is withdrawn', async () => {
    const { pool } = db;
    const deps = depsFor(pool);
    const [firstPetId] = await fillFreePlan(pool);

    await expect(createPet(deps, STAFF, NEW_PET)).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
      message: 'plan_limit_reached:active_pets',
    });

    await moveTo(deps, firstPetId, PetsV1.PetStatus.PET_STATUS_NOT_AVAILABLE);
    const created = await createPet(deps, STAFF, NEW_PET);
    expect(created.pet?.name).toBe('Rex');

    // The withdrawn pet cannot come back while the rescue is full again.
    await expect(
      moveTo(deps, firstPetId, PetsV1.PetStatus.PET_STATUS_AVAILABLE)
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
  });

  it('lets only one of two concurrent additions take the last slot', async () => {
    const { pool } = db;
    const deps = depsFor(pool);
    const [firstPetId] = await fillFreePlan(pool);
    await moveTo(deps, firstPetId, PetsV1.PetStatus.PET_STATUS_NOT_AVAILABLE);

    const results = await Promise.allSettled([
      createPet(deps, STAFF, NEW_PET),
      createPet(deps, STAFF, NEW_PET),
    ]);

    expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  });
});

describe.skipIf(!process.env.DATABASE_URL)('pet views (real Postgres)', () => {
  it('stores a single view per user, pet and hour even under concurrent requests', async () => {
    const { pool } = db;
    const deps: HandlerDeps = {
      pool,
      nats: makeNatsDouble().connection,
      rescueClient: RESCUE_CLIENT,
    };
    const petId = await insertAvailablePet(pool);

    const results = await Promise.all(
      Array.from({ length: 4 }, () => recordPetView(deps, ADOPTER, { petId }))
    );

    expect(results.filter(r => r.recorded)).toHaveLength(1);
    const { rows } = await pool.query(`SELECT 1 FROM pets.pet_views WHERE pet_id = $1`, [petId]);
    expect(rows).toHaveLength(1);
  });

  it('counts each distinct viewer once and ignores views older than a day', async () => {
    const { pool } = db;
    const deps: HandlerDeps = {
      pool,
      nats: makeNatsDouble().connection,
      rescueClient: RESCUE_CLIENT,
    };
    const petId = await insertAvailablePet(pool);
    await recordPetView(deps, ADOPTER, { petId });
    const other = testPrincipal({
      userId: randomUUID() as UserId,
      roles: ['adopter'],
      permissions: ['pets.read' as Permission],
    });
    await recordPetView(deps, other, { petId });
    await pool.query(
      `INSERT INTO pets.pet_views (view_id, pet_id, viewer_id, viewed_at)
       VALUES ($1, $2, $3, now() - interval '2 days')`,
      [randomUUID(), petId, randomUUID()]
    );

    const res = await getViewsToday(deps, ADOPTER, { petIds: [petId] });

    expect(res.counts).toEqual([{ petId, views: 2 }]);
  });

  it('counts a viewer who came back in several different hours once', async () => {
    const { pool } = db;
    const deps: HandlerDeps = {
      pool,
      nats: makeNatsDouble().connection,
      rescueClient: RESCUE_CLIENT,
    };
    const petId = await insertAvailablePet(pool);
    const viewerId = randomUUID();
    await pool.query(
      `INSERT INTO pets.pet_views (view_id, pet_id, viewer_id, viewed_at)
       VALUES ($1, $4, $5, now() - interval '1 hour'),
              ($2, $4, $5, now() - interval '3 hours'),
              ($3, $4, $5, now() - interval '5 hours')`,
      [randomUUID(), randomUUID(), randomUUID(), petId, viewerId]
    );

    const res = await getViewsToday(deps, ADOPTER, { petIds: [petId] });

    expect(res.counts).toEqual([{ petId, views: 1 }]);
  });

  it('drops views older than the retention window and keeps recent ones', async () => {
    const { pool } = db;
    const petId = await insertAvailablePet(pool);
    await pool.query(
      `INSERT INTO pets.pet_views (view_id, pet_id, viewer_id, viewed_at)
       VALUES ($1, $2, $3, now() - interval '30 days'), ($4, $2, $5, now())`,
      [randomUUID(), petId, randomUUID(), randomUUID(), randomUUID()]
    );

    const deleted = await prunePetViews(pool);

    expect(deleted).toBe(1);
    const { rows } = await pool.query(`SELECT 1 FROM pets.pet_views`);
    expect(rows).toHaveLength(1);
  });
});

const BASE_CREATE: PetsV1.CreatePetRequest = {
  name: 'Buddy',
  rescueId: RESCUE_ID,
  type: PetsV1.PetType.PET_TYPE_DOG,
  gender: PetsV1.PetGender.PET_GENDER_MALE,
  size: PetsV1.PetSize.PET_SIZE_LARGE,
  ageGroup: PetsV1.PetAgeGroup.PET_AGE_GROUP_ADULT,
  specialNeeds: false,
  houseTrained: true,
  temperamentJson: '[]',
  tagsJson: '[]',
  extraJson: '{}',
};

type SeededBreeds = {
  labrador: string;
  poodle: string;
  catShorthair: string;
};

// 'Domestic Shorthair' exists for two species, so only a species-aware lookup
// picks the right row. Migration 013 already seeds some of these pairs, so
// insert only the missing ones and read back the ids actually stored.
const seedBreeds = async (pool: HandlerDeps['pool']): Promise<SeededBreeds> => {
  await pool.query(
    `INSERT INTO pets.breeds (breed_id, species, name) VALUES
       ($1, 'dog', 'Labrador Retriever'),
       ($2, 'dog', 'Poodle'),
       ($3, 'dog', 'Domestic Shorthair'),
       ($4, 'cat', 'Domestic Shorthair')
     ON CONFLICT (species, name) DO NOTHING`,
    [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  );
  const idOf = async (species: string, name: string): Promise<string> => {
    const { rows } = await pool.query<{ breed_id: string }>(
      `SELECT breed_id FROM pets.breeds WHERE species = $1 AND name = $2`,
      [species, name]
    );
    return rows[0].breed_id;
  };
  return {
    labrador: await idOf('dog', 'Labrador Retriever'),
    poodle: await idOf('dog', 'Poodle'),
    catShorthair: await idOf('cat', 'Domestic Shorthair'),
  };
};

const storedBreeds = async (pool: HandlerDeps['pool'], petId: string) => {
  const { rows } = await pool.query<{
    breed_id: string | null;
    secondary_breed_id: string | null;
  }>(`SELECT breed_id, secondary_breed_id FROM pets.pets WHERE pet_id = $1`, [petId]);
  return rows[0];
};

describe.skipIf(!process.env.DATABASE_URL)(
  'createPet / updatePet breed names (real Postgres)',
  () => {
    it('stores the breed_id for a breed name on create', async () => {
      const { pool } = db;
      const deps: HandlerDeps = {
        pool,
        nats: makeNatsDouble().connection,
        rescueClient: RESCUE_CLIENT,
      };
      const breeds = await seedBreeds(pool);

      const { pet } = await createPet(deps, STAFF, {
        ...BASE_CREATE,
        breedName: 'labrador retriever',
        secondaryBreedName: 'Poodle',
      });

      expect(await storedBreeds(pool, pet?.petId ?? '')).toEqual({
        breed_id: breeds.labrador,
        secondary_breed_id: breeds.poodle,
      });
      expect(pet?.breedId).toBe(breeds.labrador);
    });

    it("matches the breed on the pet's species when a name exists for several", async () => {
      const { pool } = db;
      const deps: HandlerDeps = {
        pool,
        nats: makeNatsDouble().connection,
        rescueClient: RESCUE_CLIENT,
      };
      const breeds = await seedBreeds(pool);

      const { pet } = await createPet(deps, STAFF, {
        ...BASE_CREATE,
        name: 'Luna',
        type: PetsV1.PetType.PET_TYPE_CAT,
        breedName: 'Domestic Shorthair',
      });

      expect((await storedBreeds(pool, pet?.petId ?? ''))?.breed_id).toBe(breeds.catShorthair);
    });

    it('rejects a breed that does not exist for the pet species, creating no pet', async () => {
      const { pool } = db;
      const deps: HandlerDeps = {
        pool,
        nats: makeNatsDouble().connection,
        rescueClient: RESCUE_CLIENT,
      };
      await seedBreeds(pool);

      await expect(
        createPet(deps, STAFF, {
          ...BASE_CREATE,
          type: PetsV1.PetType.PET_TYPE_CAT,
          breedName: 'Labrador Retriever',
        })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });

      const { rows } = await pool.query(`SELECT 1 FROM pets.pets`);
      expect(rows).toHaveLength(0);
    });

    it('stores the breed_id for a breed name on update', async () => {
      const { pool } = db;
      const deps: HandlerDeps = {
        pool,
        nats: makeNatsDouble().connection,
        rescueClient: RESCUE_CLIENT,
      };
      const breeds = await seedBreeds(pool);
      const { pet } = await createPet(deps, STAFF, BASE_CREATE);
      expect((await storedBreeds(pool, pet?.petId ?? ''))?.breed_id).toBeNull();

      await updatePet(deps, STAFF, { petId: pet?.petId ?? '', breedName: 'Poodle' });

      expect((await storedBreeds(pool, pet?.petId ?? ''))?.breed_id).toBe(breeds.poodle);
    });
  }
);

describe.skipIf(!process.env.DATABASE_URL)('getAdoptionImpact (real Postgres)', () => {
  const READER = testPrincipal({
    userId: randomUUID() as UserId,
    roles: ['rescue_staff'],
    permissions: ['pets.read' as Permission],
    rescueId: RESCUE_ID,
  });

  const insertAdopted = async (
    pool: HandlerDeps['pool'],
    rescueId: string,
    createdAt: string,
    adoptedDate: string
  ): Promise<string> => {
    const petId = randomUUID();
    await pool.query(
      `INSERT INTO pets.pets (pet_id, name, rescue_id, type, status, created_at, adopted_date)
       VALUES ($1, 'Done', $2, 'dog', 'adopted', $3, $4)`,
      [petId, rescueId, createdAt, adoptedDate]
    );
    return petId;
  };

  it('takes the median over this rescue and range, and counts returns in range', async () => {
    const { pool } = db;
    const deps: HandlerDeps = {
      pool,
      nats: makeNatsDouble().connection,
      rescueClient: RESCUE_CLIENT,
    };
    await insertAdopted(pool, RESCUE_ID, '2026-03-01', '2026-03-05');
    await insertAdopted(pool, RESCUE_ID, '2026-03-01', '2026-03-11');
    const returned = await insertAdopted(pool, RESCUE_ID, '2026-03-01', '2026-03-21');
    await insertAdopted(pool, RESCUE_ID, '2026-01-01', '2026-12-01');
    await insertAdopted(pool, randomUUID(), '2026-03-01', '2026-03-02');
    await pool.query(
      `INSERT INTO pets.pet_status_transitions
         (transition_id, pet_id, from_status, to_status, transitioned_at)
       VALUES ($1, $2, 'adopted', 'available', '2026-03-25')`,
      [randomUUID(), returned]
    );

    const res = await getAdoptionImpact(deps, READER, {
      startDate: '2026-03-01',
      endDate: '2026-03-31',
    });

    expect(res.medianDaysToAdoption).toBe(10);
    expect(res.returns).toBe(1);
  });

  it('reports no median when nothing was adopted in the range', async () => {
    const { pool } = db;
    const deps: HandlerDeps = {
      pool,
      nats: makeNatsDouble().connection,
      rescueClient: RESCUE_CLIENT,
    };
    await insertAdopted(pool, RESCUE_ID, '2026-03-01', '2026-03-05');

    const res = await getAdoptionImpact(deps, READER, {
      startDate: '2027-01-01',
      endDate: '2027-01-31',
    });

    expect(res.medianDaysToAdoption).toBeUndefined();
    expect(res.returns).toBe(0);
  });
});

describe.skipIf(!process.env.DATABASE_URL)('deletePet (real Postgres)', () => {
  const DELETER = testPrincipal({ ...STAFF, permissions: ['pets.delete' as Permission] });

  it('soft-deletes the pet and keeps the reason on the row', async () => {
    const { pool } = db;
    const deps: HandlerDeps = {
      pool,
      nats: makeNatsDouble().connection,
      rescueClient: RESCUE_CLIENT,
    };
    const petId = await insertAvailablePet(pool);

    await deletePet(deps, DELETER, { petId, reason: '  Rehomed privately  ' });

    const { rows } = await pool.query<{ deleted: boolean; deletion_reason: string | null }>(
      `SELECT deleted_at IS NOT NULL AS deleted, deletion_reason FROM pets.pets WHERE pet_id = $1`,
      [petId]
    );
    expect(rows).toEqual([{ deleted: true, deletion_reason: 'Rehomed privately' }]);
  });

  it('stores NULL when no reason is given', async () => {
    const { pool } = db;
    const deps: HandlerDeps = {
      pool,
      nats: makeNatsDouble().connection,
      rescueClient: RESCUE_CLIENT,
    };
    const petId = await insertAvailablePet(pool);

    await deletePet(deps, DELETER, { petId });

    const { rows } = await pool.query<{ deletion_reason: string | null }>(
      `SELECT deletion_reason FROM pets.pets WHERE pet_id = $1`,
      [petId]
    );
    expect(rows).toEqual([{ deletion_reason: null }]);
  });
});

// #1919: a declined adopter is shown "Pets you might like" from this list, so
// it must only ever hold pets they could actually apply for.
describe.skipIf(!process.env.DATABASE_URL)('getSimilarPets (real Postgres)', () => {
  const insertDog = async (
    pool: HandlerDeps['pool'],
    name: string,
    status: string,
    archived = false
  ): Promise<string> => {
    const petId = randomUUID();
    await pool.query(
      `INSERT INTO pets.pets (pet_id, name, rescue_id, type, status, archived)
       VALUES ($1, $2, $3, 'dog', $4, $5)`,
      [petId, name, RESCUE_ID, status, archived]
    );
    return petId;
  };

  it('suggests only available pets, never adopted, held, off-market or archived ones', async () => {
    const { pool } = db;
    const deps: HandlerDeps = {
      pool,
      nats: makeNatsDouble().connection,
      rescueClient: RESCUE_CLIENT,
    };
    const sourceId = await insertDog(pool, 'Source', 'available');
    const availableId = await insertDog(pool, 'Available', 'available');
    await insertDog(pool, 'Adopted', 'adopted');
    await insertDog(pool, 'Pending', 'pending');
    await insertDog(pool, 'Fostered', 'foster');
    await insertDog(pool, 'Medical hold', 'medical_hold');
    await insertDog(pool, 'Behavioural hold', 'behavioral_hold');
    await insertDog(pool, 'Off market', 'not_available');
    await insertDog(pool, 'Deceased', 'deceased');
    await insertDog(pool, 'Archived', 'available', true);

    const res = await getSimilarPets(deps, null, { petId: sourceId, limit: 0 });

    expect(res.pets.map(pet => pet.petId)).toEqual([availableId]);
  });
});
