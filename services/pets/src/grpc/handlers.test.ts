import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import type { Permission, RescueId, UserId } from '@adopt-dont-shop/lib.types';
import { PetsV1, RescueV1, type CreatePetRequest } from '@adopt-dont-shop/proto';

import {
  createPet,
  deletePet,
  getAdoptionImpact,
  getAdoptionStats,
  getAdoptionsByType,
  getAdoptionTrend,
  getPet,
  getPetFacets,
  getPetStats,
  getSearchSuggestions,
  getSimilarPets,
  getTopBreedsByAdoptions,
  getTopRescuesByAdoptions,
  HandlerError,
  listBreeds,
  listFavoriters,
  listPets,
  updatePet,
  updatePetStatus,
  type HandlerDeps,
} from './handlers.js';
import type { RescueClient } from './rescue-client.js';

// --- Fixtures --------------------------------------------------------

const RESCUE_ID = 'rsc-1';

// Rescue staff scoped to RESCUE_ID with the full pets permission set.
const STAFF: Principal = {
  userId: 'usr-staff' as UserId,
  roles: ['rescue_staff'],
  permissions: [
    'pets.create' as Permission,
    'pets.read' as Permission,
    'pets.update' as Permission,
    'pets.delete' as Permission,
  ],
  rescueId: RESCUE_ID as RescueId,
};

// Staff at a DIFFERENT rescue — same permissions, wrong scope.
const OTHER_STAFF: Principal = {
  userId: 'usr-other' as UserId,
  roles: ['rescue_staff'],
  permissions: [
    'pets.create' as Permission,
    'pets.update' as Permission,
    'pets.delete' as Permission,
    'pets.read' as Permission,
  ],
  rescueId: 'rsc-2' as RescueId,
};

const ADOPTER: Principal = {
  userId: 'usr-adopter' as UserId,
  roles: ['adopter'],
  permissions: ['pets.read' as Permission],
};

// The notifications service's signed system principal (see
// services/notifications/src/grpc/pets-client.ts) — the only caller
// meant to reach listFavoriters (ADS-922). Not a super_admin or plain
// admin grant: pets.favoriters.list:any is held by this principal alone.
const SERVICE_NOTIFICATIONS: Principal = {
  userId: 'svc-notifications' as UserId,
  roles: ['admin'],
  permissions: ['pets.favoriters.list:any' as Permission],
};

const SUPER_ADMIN: Principal = {
  userId: 'usr-super' as UserId,
  roles: ['super_admin'],
  permissions: [],
};

// Platform admin (admin console) — not rescue-bound, but holds the
// cross-rescue write grant the bulk Pets surface goes through.
const PLATFORM_ADMIN: Principal = {
  userId: 'usr-platform-admin' as UserId,
  roles: ['admin'],
  permissions: ['pets.manage:any' as Permission],
};

function petRow(overrides: Record<string, unknown> = {}) {
  return {
    pet_id: 'pet-1',
    name: 'Rex',
    rescue_id: RESCUE_ID,
    type: 'dog',
    status: 'available',
    gender: 'male',
    size: 'large',
    age_group: 'adult',
    breed_id: null,
    secondary_breed_id: null,
    short_description: null,
    long_description: null,
    age_years: 3,
    age_months: null,
    color: 'brown',
    archived: false,
    featured: false,
    priority_listing: false,
    adoption_fee_minor: 5000,
    adoption_fee_currency: 'GBP',
    special_needs: false,
    house_trained: true,
    temperament: ['friendly'],
    tags: [],
    good_with_children: true,
    good_with_dogs: true,
    good_with_cats: null,
    good_with_small_animals: null,
    medical_notes: null,
    behavioral_notes: null,
    view_count: 0,
    favorite_count: 0,
    application_count: 0,
    available_since: new Date('2026-06-01T00:00:00Z'),
    adopted_date: null,
    created_at: new Date('2026-06-01T00:00:00Z'),
    updated_at: new Date('2026-06-01T00:00:00Z'),
    ...overrides,
  };
}

function makeMocks() {
  const client = { query: vi.fn(), release: vi.fn() };
  const pool = { connect: vi.fn().mockResolvedValue(client), query: vi.fn() };
  const natsPublish = vi.fn();
  // JetStream publish routes to the same spy so existing publish assertions
  // keep working; withTransaction now publishes via nats.jetstream().publish().
  const nats = { publish: natsPublish, jetstream: () => ({ publish: natsPublish }) };
  // Default: a verified rescue whose staff list is STAFF + OTHER_STAFF.
  const rescueClient = {
    getRescue: vi.fn().mockResolvedValue({ rescue: undefined }),
    listStaffMembers: vi.fn().mockResolvedValue({
      staffMembers: [
        RescueV1.StaffMember.fromPartial({ userId: STAFF.userId, rescueId: RESCUE_ID }),
        RescueV1.StaffMember.fromPartial({ userId: OTHER_STAFF.userId, rescueId: 'rsc-2' }),
      ],
    }),
  };
  // withTransaction's inline outbox DELETE runs on the pool after commit. It is
  // infrastructure, so answer it without consuming the scripted business rows.
  const handlerPool = {
    ...pool,
    query: (sql: string, ...args: unknown[]) =>
      /event_outbox/i.test(sql)
        ? Promise.resolve({ rows: [], rowCount: 0 })
        : pool.query(sql, ...args),
  };
  const deps: HandlerDeps = {
    pool: handlerPool as unknown as Pool,
    nats: nats as unknown as NatsConnection,
    rescueClient: rescueClient as unknown as RescueClient,
  };
  return { deps, poolMock: pool, clientMock: client, natsMock: nats, rescueClient };
}

// The decoded `{ id, payload }` envelopes published on `subject`.
function publishedOn(mocks: ReturnType<typeof makeMocks>, subject: string) {
  const decoder = new TextDecoder();
  return mocks.natsMock.publish.mock.calls
    .filter(([s]) => s === subject)
    .map(
      ([, data]) =>
        JSON.parse(decoder.decode(data as Uint8Array)) as {
          id: string;
          payload: Record<string, unknown>;
        }
    );
}

const BASE_CREATE: CreatePetRequest = {
  name: 'Rex',
  rescueId: RESCUE_ID,
  type: PetsV1.PetType.PET_TYPE_DOG,
  gender: PetsV1.PetGender.PET_GENDER_MALE,
  size: PetsV1.PetSize.PET_SIZE_LARGE,
  ageGroup: PetsV1.PetAgeGroup.PET_AGE_GROUP_ADULT,
  specialNeeds: false,
  houseTrained: true,
  temperamentJson: '["friendly"]',
  tagsJson: '[]',
  extraJson: '{}',
};

// --- createPet -------------------------------------------------------

describe('createPet', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects missing name / rescue_id / type', async () => {
    await expect(createPet(mocks.deps, STAFF, { ...BASE_CREATE, name: '' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    // A caller with no rescue of their own (super_admin) must name one.
    await expect(
      createPet(mocks.deps, SUPER_ADMIN, { ...BASE_CREATE, rescueId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(
      createPet(mocks.deps, STAFF, { ...BASE_CREATE, type: PetsV1.PetType.PET_TYPE_UNSPECIFIED })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it("lists the pet under the staff member's own rescue when none is named", async () => {
    let insertParams: unknown[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.includes('INSERT INTO pets.pets')) {
        insertParams = params;
      }
      return { rows: [petRow()] };
    });

    await createPet(mocks.deps, STAFF, { ...BASE_CREATE, rescueId: '' });

    expect(insertParams[2]).toBe(STAFF.rescueId);
  });

  it('PERMISSION_DENIED when staff is scoped to a different rescue', async () => {
    await expect(createPet(mocks.deps, OTHER_STAFF, BASE_CREATE)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('PERMISSION_DENIED when the rescue is not verified (pending / suspended / rejected)', async () => {
    // RescueService.Get answers NOT_FOUND for any non-verified rescue.
    mocks.rescueClient.getRescue.mockRejectedValue({ code: 5 });
    await expect(createPet(mocks.deps, STAFF, BASE_CREATE)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(mocks.poolMock.connect).not.toHaveBeenCalled();
  });

  it('PERMISSION_DENIED when the caller was removed from the rescue, even with a stale principal', async () => {
    mocks.rescueClient.listStaffMembers.mockResolvedValue({ staffMembers: [] });
    await expect(createPet(mocks.deps, STAFF, BASE_CREATE)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(mocks.poolMock.connect).not.toHaveBeenCalled();
  });

  it('INTERNAL (not allowed) when the rescue service cannot be reached', async () => {
    mocks.rescueClient.getRescue.mockRejectedValue({ code: 14 });
    await expect(createPet(mocks.deps, STAFF, BASE_CREATE)).rejects.toMatchObject({
      code: 'INTERNAL',
    });
  });

  describe('plan limit on active pets', () => {
    // Answers the in-transaction count of the rescue's active pets.
    const withActivePets = (count: number) =>
      mocks.clientMock.query.mockImplementation(async (sql: string) =>
        /active_count/.test(sql) ? { rows: [{ active_count: count }] } : { rows: [petRow()] }
      );
    const insertedPet = () =>
      mocks.clientMock.query.mock.calls.some(([sql]) =>
        String(sql).includes('INSERT INTO pets.pets')
      );

    it('refuses a new pet once a free rescue has 25 active pets, with no write and no event', async () => {
      withActivePets(25);
      await expect(createPet(mocks.deps, STAFF, BASE_CREATE)).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
        message: 'plan_limit_reached:active_pets',
      });
      expect(insertedPet()).toBe(false);
      expect(mocks.natsMock.publish).not.toHaveBeenCalled();
    });

    it('accepts the 25th pet on the free plan', async () => {
      withActivePets(24);
      await createPet(mocks.deps, STAFF, BASE_CREATE);
      expect(insertedPet()).toBe(true);
    });

    it('applies the higher limit of a paid plan', async () => {
      mocks.rescueClient.getRescue.mockResolvedValue({
        rescue: RescueV1.Rescue.fromPartial({ plan: 'growth' }),
      });
      withActivePets(25);
      await createPet(mocks.deps, STAFF, BASE_CREATE);
      expect(insertedPet()).toBe(true);
    });

    it('treats an expired paid plan as free', async () => {
      mocks.rescueClient.getRescue.mockResolvedValue({
        rescue: RescueV1.Rescue.fromPartial({
          plan: 'professional',
          planExpiresAt: '2020-01-01T00:00:00.000Z',
        }),
      });
      withActivePets(25);
      await expect(createPet(mocks.deps, STAFF, BASE_CREATE)).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
      });
    });

    it('never blocks an unlimited plan', async () => {
      mocks.rescueClient.getRescue.mockResolvedValue({
        rescue: RescueV1.Rescue.fromPartial({ plan: 'professional' }),
      });
      withActivePets(5000);
      await createPet(mocks.deps, STAFF, BASE_CREATE);
      expect(insertedPet()).toBe(true);
    });

    it('does not apply to a platform admin', async () => {
      withActivePets(5000);
      await createPet(mocks.deps, SUPER_ADMIN, BASE_CREATE);
      expect(insertedPet()).toBe(true);
    });
  });

  it('super_admin creates without consulting the rescue service', async () => {
    mocks.clientMock.query.mockResolvedValue({ rows: [petRow()] });
    await createPet(mocks.deps, SUPER_ADMIN, BASE_CREATE);
    expect(mocks.rescueClient.getRescue).not.toHaveBeenCalled();
  });

  it('inserts inside a transaction and publishes pets.created AFTER commit', async () => {
    const order: string[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      // event_outbox queries are withTransaction's outbox plumbing, not the
      // handler's own SQL — skip them so the verb order reflects the handler.
      if (!sql.includes('event_outbox')) {
        order.push(sql.trim().split(/\s+/)[0]);
      }
      return { rows: [petRow()] };
    });
    mocks.natsMock.publish.mockImplementation(() => order.push('NATS_PUBLISH'));

    const res = await createPet(mocks.deps, STAFF, BASE_CREATE);
    expect(res.pet?.name).toBe('Rex');
    expect(res.pet?.status).toBe(PetsV1.PetStatus.PET_STATUS_AVAILABLE);
    // The two SELECTs are the plan-limit check: per-rescue lock, then count.
    expect(order).toEqual(['BEGIN', 'SELECT', 'SELECT', 'INSERT', 'COMMIT', 'NATS_PUBLISH']);
  });

  it("carries the listing's descriptions on pets.created so moderation can scan them", async () => {
    mocks.clientMock.query.mockResolvedValue({ rows: [petRow()] });

    await createPet(mocks.deps, STAFF, {
      ...BASE_CREATE,
      shortDescription: 'Friendly lab',
      longDescription: 'Loves walks and other dogs.',
    });

    const data = mocks.natsMock.publish.mock.calls[0][1] as Uint8Array | string;
    const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
    expect(JSON.parse(text).payload).toMatchObject({
      shortDescription: 'Friendly lab',
      longDescription: 'Loves walks and other dogs.',
    });
  });

  it('super_admin can create for any rescue', async () => {
    mocks.clientMock.query.mockResolvedValue({ rows: [petRow()] });
    const res = await createPet(mocks.deps, SUPER_ADMIN, BASE_CREATE);
    expect(res.pet?.petId).toBe('pet-1');
  });

  it('persists the extra_json blob (image_urls + good_with_*) on insert (ADS-1155)', async () => {
    let insertSql = '';
    let insertParams: unknown[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string, params: unknown[]) => {
      // Capture the handler's own INSERT, not withTransaction's event_outbox one.
      if (sql.includes('INSERT INTO pets.pets')) {
        insertSql = sql;
        insertParams = params;
      }
      return {
        rows: [petRow({ extra_json: { image_urls: ['/x.jpg'], good_with_children: true } })],
      };
    });

    const res = await createPet(mocks.deps, STAFF, {
      ...BASE_CREATE,
      extraJson: JSON.stringify({ image_urls: ['/x.jpg'], good_with_children: true }),
    });

    // The blob is written into the extra_json column, not dropped.
    expect(insertSql).toMatch(/extra_json/);
    expect(insertParams.some(p => typeof p === 'string' && p.includes('image_urls'))).toBe(true);
    // …and it round-trips back through the response.
    const extra = JSON.parse(res.pet?.extraJson ?? '') as Record<string, unknown>;
    expect(extra.image_urls).toEqual(['/x.jpg']);
    expect(extra.good_with_children).toBe(true);
  });

  it('rejects an unsafe image url in extra_json.image_urls (ADS-1343)', async () => {
    await expect(
      createPet(mocks.deps, STAFF, {
        ...BASE_CREATE,
        extraJson: JSON.stringify({ image_urls: ['javascript:alert(1)'] }),
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });

    await expect(
      createPet(mocks.deps, STAFF, {
        ...BASE_CREATE,
        extraJson: JSON.stringify({ image_urls: ['https://evil.example.com/a.jpg'] }),
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('folds a bare `images` list into image_urls (image_urls first, deduped) and never stores it', async () => {
    let storedExtra = '';
    mocks.clientMock.query.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.includes('INSERT INTO pets.pets')) {
        storedExtra = params.find(p => typeof p === 'string' && p.includes('image_urls')) as string;
      }
      return { rows: [petRow()] };
    });

    await createPet(mocks.deps, STAFF, {
      ...BASE_CREATE,
      extraJson: JSON.stringify({ image_urls: ['/a.jpg'], images: ['/a.jpg', '/b.jpg'] }),
    });

    const extra = JSON.parse(storedExtra) as Record<string, unknown>;
    expect(extra.image_urls).toEqual(['/a.jpg', '/b.jpg']);
    expect('images' in extra).toBe(false);
  });

  it('rejects an unsafe image url in extra_json.images too', async () => {
    await expect(
      createPet(mocks.deps, STAFF, {
        ...BASE_CREATE,
        extraJson: JSON.stringify({ images: ['https://evil.example.com/a.jpg'] }),
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });

    await expect(
      createPet(mocks.deps, STAFF, {
        ...BASE_CREATE,
        extraJson: JSON.stringify({ images: ['//evil.example.com/a.jpg'] }),
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  describe('breed names', () => {
    const BREED_ID = '11111111-1111-4111-8111-111111111111';
    const SECOND_BREED_ID = '22222222-2222-4222-8222-222222222222';

    // pool.query answers the breed lookup; clientMock answers the insert.
    const mockBreeds = (byName: Record<string, string>) =>
      mocks.poolMock.query.mockImplementation(async (_sql: string, params: unknown[]) => {
        const id = byName[String(params[1]).toLowerCase()];
        return { rows: id ? [{ breed_id: id }] : [] };
      });

    const captureInsert = () => {
      const captured: { params: unknown[] } = { params: [] };
      mocks.clientMock.query.mockImplementation(async (sql: string, params: unknown[]) => {
        if (sql.includes('INSERT INTO pets.pets')) {
          captured.params = params;
        }
        return { rows: [petRow()] };
      });
      return captured;
    };

    it('stores the breed_id that the breed name resolves to, matched on the pet type', async () => {
      mockBreeds({ 'labrador retriever': BREED_ID, poodle: SECOND_BREED_ID });
      const insert = captureInsert();

      await createPet(mocks.deps, STAFF, {
        ...BASE_CREATE,
        breedName: 'Labrador Retriever',
        secondaryBreedName: 'Poodle',
      });

      // $8 / $9 are breed_id / secondary_breed_id.
      expect(insert.params[7]).toBe(BREED_ID);
      expect(insert.params[8]).toBe(SECOND_BREED_ID);
      expect(mocks.poolMock.query).toHaveBeenCalledWith(expect.stringContaining('pets.breeds'), [
        'dog',
        'Labrador Retriever',
      ]);
    });

    it('matches the name case-insensitively', async () => {
      mockBreeds({ 'labrador retriever': BREED_ID });
      const insert = captureInsert();

      await createPet(mocks.deps, STAFF, { ...BASE_CREATE, breedName: 'labrador RETRIEVER' });

      expect(insert.params[7]).toBe(BREED_ID);
    });

    it('rejects an unknown breed name with INVALID_ARGUMENT and writes nothing', async () => {
      mockBreeds({});

      await expect(
        createPet(mocks.deps, STAFF, { ...BASE_CREATE, breedName: 'Space Dog' })
      ).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
        message: expect.stringContaining('Space Dog'),
      });
      expect(mocks.clientMock.query).not.toHaveBeenCalled();
    });

    it('lets an explicit breed_id win over a name, without a lookup', async () => {
      const insert = captureInsert();

      await createPet(mocks.deps, STAFF, {
        ...BASE_CREATE,
        breedId: BREED_ID,
        breedName: 'Something Else',
      });

      expect(insert.params[7]).toBe(BREED_ID);
      expect(mocks.poolMock.query).not.toHaveBeenCalled();
    });

    it('leaves the breed null when no breed is sent', async () => {
      const insert = captureInsert();

      await createPet(mocks.deps, STAFF, BASE_CREATE);

      expect(insert.params[7]).toBeNull();
      expect(mocks.poolMock.query).not.toHaveBeenCalled();
    });
  });
});

// --- getPet ----------------------------------------------------------

describe('per-pet application cap', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  // Runs updatePet against an existing pet row and returns the UPDATE SQL + params.
  async function runUpdate(
    existingCap: number | null,
    req: Record<string, unknown>,
    principal: Principal = STAFF,
    resultingCap: number | null = existingCap
  ) {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [petRow({ max_open_applications: existingCap })],
    });
    let update: { sql: string; params: unknown[] } = { sql: '', params: [] };
    mocks.clientMock.query.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.trim().startsWith('UPDATE')) {
        update = { sql, params };
      }
      return { rows: [petRow({ max_open_applications: resultingCap, version: 4 })] };
    });
    const res = await updatePet(mocks.deps, principal, { petId: 'pet-1', ...req } as never);
    return { res, update };
  }

  const auditPayloads = () =>
    publishedOn(mocks, 'pets.actionTaken').map(e => ({ id: e.id, ...e.payload }));

  describe('createPet', () => {
    it('stores the cap, reads it back and audits it', async () => {
      let insertParams: unknown[] = [];
      mocks.clientMock.query.mockImplementation(async (sql: string, params: unknown[]) => {
        if (sql.includes('INSERT INTO pets.pets')) {
          insertParams = params;
        }
        return { rows: [petRow({ max_open_applications: 5 })] };
      });

      const res = await createPet(mocks.deps, STAFF, { ...BASE_CREATE, maxOpenApplications: 5 });

      expect(insertParams).toContain(5);
      expect(res.pet?.maxOpenApplications).toBe(5);
      expect(auditPayloads()).toMatchObject([
        {
          action: 'updateApplicationCap',
          aggregateType: 'pet',
          actorUserId: STAFF.userId,
          payload: { rescueId: RESCUE_ID, previous: null, current: 5 },
        },
      ]);
    });

    it('leaves the pet uncapped and writes no audit event when no cap is given', async () => {
      mocks.clientMock.query.mockResolvedValue({ rows: [petRow()] });

      const res = await createPet(mocks.deps, STAFF, BASE_CREATE);

      expect(res.pet?.maxOpenApplications).toBeUndefined();
      expect(auditPayloads()).toEqual([]);
    });

    it.each([0, -1, 1.5])('rejects a cap of %s before touching the database', async cap => {
      await expect(
        createPet(mocks.deps, STAFF, { ...BASE_CREATE, maxOpenApplications: cap })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      expect(mocks.poolMock.connect).not.toHaveBeenCalled();
    });
  });

  describe('updatePet', () => {
    it('sets a cap on an uncapped pet and audits previous and current', async () => {
      const { res, update } = await runUpdate(null, { maxOpenApplications: 5 }, STAFF, 5);

      expect(update.sql).toMatch(/max_open_applications = \$1/);
      expect(update.params[0]).toBe(5);
      expect(res.pet?.maxOpenApplications).toBe(5);
      expect(auditPayloads()).toMatchObject([
        {
          id: 'pets.actionTaken.updateApplicationCap.pet-1.4',
          action: 'updateApplicationCap',
          actorUserId: STAFF.userId,
          payload: { rescueId: RESCUE_ID, previous: null, current: 5 },
        },
      ]);
    });

    it('changes an existing cap and audits both values', async () => {
      await runUpdate(5, { maxOpenApplications: 8 }, STAFF, 8);

      expect(auditPayloads()).toMatchObject([{ payload: { previous: 5, current: 8 } }]);
    });

    it('clears the cap back to no cap and audits it', async () => {
      const { res, update } = await runUpdate(8, { clearMaxOpenApplications: true }, STAFF, null);

      expect(update.sql).toMatch(/max_open_applications = NULL/);
      expect(res.pet?.maxOpenApplications).toBeUndefined();
      expect(auditPayloads()).toMatchObject([{ payload: { previous: 8, current: null } }]);
    });

    it('does not audit when the cap is submitted unchanged', async () => {
      await runUpdate(5, { maxOpenApplications: 5, name: 'Rexy' });

      expect(auditPayloads()).toEqual([]);
    });

    it('does not audit an update that does not mention the cap', async () => {
      await runUpdate(5, { name: 'Rexy' });

      expect(auditPayloads()).toEqual([]);
    });

    it.each([0, -3, 2.5])('rejects a cap of %s without writing', async cap => {
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });

      await expect(
        updatePet(mocks.deps, STAFF, { petId: 'pet-1', maxOpenApplications: cap } as never)
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      expect(mocks.clientMock.query).not.toHaveBeenCalled();
    });

    it('rejects setting and clearing the cap in the same request', async () => {
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });

      await expect(
        updatePet(mocks.deps, STAFF, {
          petId: 'pet-1',
          maxOpenApplications: 3,
          clearMaxOpenApplications: true,
        } as never)
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      expect(mocks.clientMock.query).not.toHaveBeenCalled();
    });

    it('refuses staff of another rescue', async () => {
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });

      await expect(
        updatePet(mocks.deps, OTHER_STAFF, { petId: 'pet-1', maxOpenApplications: 3 } as never)
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    });

    it('refuses a role whose field permissions only let it read the cap', async () => {
      const readOnlyRole: Principal = { ...STAFF, roles: ['moderator'] };
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });

      await expect(
        updatePet(mocks.deps, readOnlyRole, { petId: 'pet-1', maxOpenApplications: 3 } as never)
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      expect(mocks.clientMock.query).not.toHaveBeenCalled();
    });
  });

  describe('reading', () => {
    it('shows the cap to the pet rescue staff', async () => {
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ max_open_applications: 4 })] });

      const res = await getPet(mocks.deps, STAFF, { petId: 'pet-1' });

      expect(res.pet?.maxOpenApplications).toBe(4);
    });

    it('hides the cap from adopters and anonymous visitors', async () => {
      mocks.poolMock.query.mockResolvedValue({ rows: [petRow({ max_open_applications: 4 })] });

      const asAdopter = await getPet(mocks.deps, ADOPTER, { petId: 'pet-1' });
      const anonymous = await getPet(mocks.deps, null, { petId: 'pet-1' });

      expect(asAdopter.pet?.maxOpenApplications).toBeUndefined();
      expect(anonymous.pet?.maxOpenApplications).toBeUndefined();
    });

    it('reads existing pets (no stored cap) back with no cap', async () => {
      mocks.poolMock.query.mockResolvedValueOnce({
        rows: [petRow({ max_open_applications: null })],
      });

      const res = await getPet(mocks.deps, STAFF, { petId: 'pet-1' });

      expect(res.pet?.maxOpenApplications).toBeUndefined();
    });
  });
});

describe('getPet', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('returns the pet for any pets.read holder (adopter browse)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    const res = await getPet(mocks.deps, ADOPTER, { petId: 'pet-1' });
    expect(res.pet?.name).toBe('Rex');
    // temperament + extra surfaced as JSON strings
    expect(JSON.parse(res.pet?.temperamentJson ?? '')).toEqual(['friendly']);
    expect(JSON.parse(res.pet?.extraJson ?? '')).toMatchObject({ goodWithChildren: true });
  });

  it('NOT_FOUND when missing/soft-deleted', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(getPet(mocks.deps, ADOPTER, { petId: 'ghost' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('strips internal notes for a non-staff reader', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [petRow({ medical_notes: 'allergic to chicken', behavioral_notes: 'shy' })],
    });
    const res = await getPet(mocks.deps, ADOPTER, { petId: 'pet-1' });
    const extra = JSON.parse(res.pet?.extraJson ?? '') as Record<string, unknown>;
    expect(extra.medicalNotes).toBeUndefined();
    expect(extra.behavioralNotes).toBeUndefined();
  });

  it('keeps internal notes for rescue staff of the pet rescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [petRow({ medical_notes: 'allergic to chicken', behavioral_notes: 'shy' })],
    });
    const res = await getPet(mocks.deps, STAFF, { petId: 'pet-1' });
    const extra = JSON.parse(res.pet?.extraJson ?? '') as Record<string, unknown>;
    expect(extra.medicalNotes).toBe('allergic to chicken');
    expect(extra.behavioralNotes).toBe('shy');
  });

  it('NOT_FOUND for a non-staff reader on a terminal-status pet', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ status: 'adopted' })] });
    await expect(getPet(mocks.deps, ADOPTER, { petId: 'pet-1' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('NOT_FOUND for a non-staff reader on an archived pet', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ archived: true })] });
    await expect(getPet(mocks.deps, ADOPTER, { petId: 'pet-1' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('lets an anonymous visitor view an available pet with notes stripped (ADS-1168)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [petRow({ medical_notes: 'sensitive', behavioral_notes: 'sensitive' })],
    });
    const res = await getPet(mocks.deps, null, { petId: 'pet-1' });
    expect(res.pet?.name).toBe('Rex');
    const extra = JSON.parse(res.pet?.extraJson ?? '') as Record<string, unknown>;
    expect(extra.medicalNotes).toBeUndefined();
    expect(extra.behavioralNotes).toBeUndefined();
  });

  it('NOT_FOUND for an anonymous visitor on a terminal-status pet (ADS-1168)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ status: 'adopted' })] });
    await expect(getPet(mocks.deps, null, { petId: 'pet-1' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('lets rescue staff of the pet rescue view a terminal-status pet', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ status: 'adopted' })] });
    const res = await getPet(mocks.deps, STAFF, { petId: 'pet-1' });
    expect(res.pet?.status).toBe(PetsV1.PetStatus.PET_STATUS_ADOPTED);
  });

  it('hides another rescue staff’s terminal pet (treats them as non-privileged)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ status: 'adopted' })] });
    // OTHER_STAFF is scoped to rsc-2; the pet belongs to rsc-1.
    await expect(getPet(mocks.deps, OTHER_STAFF, { petId: 'pet-1' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('round-trips the stored extra_json blob (image_urls + good_with_*) (ADS-1155)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [
        petRow({ extra_json: { image_urls: ['https://cdn/a.jpg'], good_with_children: true } }),
      ],
    });
    const res = await getPet(mocks.deps, ADOPTER, { petId: 'pet-1' });
    const extra = JSON.parse(res.pet?.extraJson ?? '') as Record<string, unknown>;
    expect(extra.image_urls).toEqual(['https://cdn/a.jpg']);
    expect(extra.good_with_children).toBe(true);
  });

  it('never leaks internal notes stored in the blob to a non-privileged reader (ADS-1155)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [petRow({ extra_json: { medical_notes: 'secret', medicalNotes: 'secret' } })],
    });
    const res = await getPet(mocks.deps, ADOPTER, { petId: 'pet-1' });
    const extra = JSON.parse(res.pet?.extraJson ?? '') as Record<string, unknown>;
    expect(extra.medical_notes).toBeUndefined();
    expect(extra.medicalNotes).toBeUndefined();
  });
});

// --- listPets --------------------------------------------------------

describe('listPets', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('returns a page + next_cursor when more rows exist', async () => {
    const rows = Array.from({ length: 3 }, (_, i) =>
      petRow({ pet_id: `pet-${i}`, created_at: new Date(2026, 5, 3 - i) })
    );
    mocks.poolMock.query.mockResolvedValueOnce({ rows });
    const res = await listPets(mocks.deps, ADOPTER, { limit: 2, cursor: undefined } as never);
    expect(res.pets).toHaveLength(2);
    expect(res.nextCursor).toBeDefined();
  });

  it('rejects limit over the max', async () => {
    await expect(listPets(mocks.deps, ADOPTER, { limit: 101 } as never)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('rejects a negative limit (would otherwise emit a negative SQL LIMIT)', async () => {
    await expect(listPets(mocks.deps, ADOPTER, { limit: -1 } as never)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('applies status + rescue filters to the query', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listPets(mocks.deps, STAFF, {
      limit: 0,
      statusFilter: PetsV1.PetStatus.PET_STATUS_AVAILABLE,
      rescueIdFilter: RESCUE_ID,
    } as never);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(sql).toMatch(/status = \$1/);
    expect(sql).toMatch(/rescue_id = \$2/);
    expect(params).toContain('available');
    expect(params).toContain(RESCUE_ID);
  });

  it('restricts to featured pets when featuredFilter is set', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listPets(mocks.deps, ADOPTER, { limit: 0, featuredFilter: true } as never);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(sql).toMatch(/featured = \$/);
    expect(params).toContain(true);
  });

  it('does not filter on featured when featuredFilter is false/unset', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listPets(mocks.deps, ADOPTER, { limit: 0, featuredFilter: false } as never);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(sql).not.toMatch(/featured = /);
    expect(params).not.toContain(true);
  });

  it('page mode: runs a COUNT, offsets, honours sort, and returns the total', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [{ count: '42' }] }) // COUNT
      .mockResolvedValueOnce({ rows: [] }); // page SELECT
    const res = await listPets(mocks.deps, ADOPTER, {
      limit: 12,
      page: 3,
      sortBy: 'name',
      sortOrder: 'ASC',
    } as never);

    const countSql = mocks.poolMock.query.mock.calls[0][0] as string;
    expect(countSql).toMatch(/SELECT COUNT\(\*\)/);

    const selectSql = mocks.poolMock.query.mock.calls[1][0] as string;
    const selectParams = mocks.poolMock.query.mock.calls[1][1] as unknown[];
    expect(selectSql).toMatch(/ORDER BY name ASC/);
    expect(selectSql).toMatch(/LIMIT \$\d+ OFFSET \$\d+/);
    expect(selectParams).toContain(24); // offset = (3 - 1) * 12
    expect(res.total).toBe(42);
    expect(res.nextCursor).toBeUndefined();
  });

  it('page mode: applies search / breed / gender / age-group filters', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [{ count: '0' }] })
      .mockResolvedValueOnce({ rows: [] });
    await listPets(mocks.deps, ADOPTER, {
      limit: 12,
      page: 1,
      search: 'rex',
      breed: 'labr',
      genderFilter: PetsV1.PetGender.PET_GENDER_MALE,
      ageGroupFilter: PetsV1.PetAgeGroup.PET_AGE_GROUP_ADULT,
    } as never);

    const countSql = mocks.poolMock.query.mock.calls[0][0] as string;
    const countParams = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(countSql).toMatch(/search_vector @@ websearch_to_tsquery/);
    expect(countSql).toMatch(/breed_id IN \(SELECT breed_id FROM pets\.breeds/);
    expect(countSql).toMatch(/gender = \$/);
    expect(countSql).toMatch(/age_group = \$/);
    expect(countParams).toContain('rex');
    expect(countParams).toContain('%labr%');
  });

  it('escapes a literal "%" in the breed filter instead of matching every breed (ADS-1349)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listPets(mocks.deps, ADOPTER, { limit: 0, breed: '%' } as never);
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    // Unescaped, '%' is a wildcard that matches every breed name — the
    // filter would silently broaden to "no filter at all" and enable
    // catalogue enumeration. It must be bound as a literal character.
    expect(params).toContain('%\\%%');
    expect(params).not.toContain('%%%');
  });

  it('escapes LIKE wildcards (% and _) anywhere in the breed filter (ADS-1349)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listPets(mocks.deps, ADOPTER, { limit: 0, breed: 'la%b_rador' } as never);
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(params).toContain('%la\\%b\\_rador%');
  });

  it('rejects an unknown sort column (falls back to created_at, no injection)', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [{ count: '0' }] })
      .mockResolvedValueOnce({ rows: [] });
    await listPets(mocks.deps, ADOPTER, {
      limit: 12,
      page: 1,
      sortBy: 'name; DROP TABLE pets;--',
    } as never);
    const selectSql = mocks.poolMock.query.mock.calls[1][0] as string;
    expect(selectSql).toMatch(/ORDER BY created_at DESC/);
    expect(selectSql).not.toMatch(/DROP TABLE/);
  });

  it('stays in cursor mode (single query, no total) when page is unset', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    const res = await listPets(mocks.deps, ADOPTER, { limit: 12 } as never);
    expect(res.total).toBeUndefined();
    expect(mocks.poolMock.query).toHaveBeenCalledTimes(1);
  });

  it('pins rescue staff to their own rescue, ignoring a foreign rescueIdFilter', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    // STAFF is scoped to rsc-1 but asks for rsc-2's pets.
    await listPets(mocks.deps, STAFF, { limit: 0, rescueIdFilter: 'rsc-2' } as never);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(sql).toMatch(/rescue_id = \$1/);
    // Scoped to their own rescue — the foreign filter is not honoured.
    expect(params).toContain(RESCUE_ID);
    expect(params).not.toContain('rsc-2');
  });

  it('scopes rescue staff to their own rescue even with no filter', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listPets(mocks.deps, STAFF, { limit: 0 } as never);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(sql).toMatch(/rescue_id = \$1/);
    expect(params).toContain(RESCUE_ID);
  });

  it('lets a pets.read:any admin target any rescue', async () => {
    const adminAny: Principal = {
      userId: 'usr-admin' as UserId,
      roles: ['admin'],
      permissions: ['pets.read' as Permission, 'pets.read:any' as Permission],
      rescueId: RESCUE_ID as RescueId,
    };
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listPets(mocks.deps, adminAny, { limit: 0, rescueIdFilter: 'rsc-2' } as never);
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(params).toContain('rsc-2');
  });

  it('lets an adopter browse the catalogue across rescues (no rescue filter)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listPets(mocks.deps, ADOPTER, { limit: 0 } as never);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    // No rescue_id predicate is forced on a public browse.
    expect(sql).not.toMatch(/rescue_id =/);
  });

  it('hides terminal + archived pets from a public browse', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listPets(mocks.deps, ADOPTER, { limit: 0 } as never);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(sql).toMatch(/status NOT IN/);
    expect(sql).toMatch(/archived = false/);
    expect(params).toEqual(expect.arrayContaining(['adopted', 'deceased', 'not_available']));
  });

  it('does not hide statuses from rescue staff (own-rescue view)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listPets(mocks.deps, STAFF, { limit: 0 } as never);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    expect(sql).not.toMatch(/status NOT IN/);
    expect(sql).not.toMatch(/archived = false/);
  });

  it('strips internal notes from public browse results', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [petRow({ medical_notes: 'sensitive', behavioral_notes: 'sensitive' })],
    });
    const res = await listPets(mocks.deps, ADOPTER, { limit: 2 } as never);
    const extra = JSON.parse(res.pets[0].extraJson) as Record<string, unknown>;
    expect(extra.medicalNotes).toBeUndefined();
    expect(extra.behavioralNotes).toBeUndefined();
  });

  it('lets an anonymous visitor browse — hides terminal/archived + strips notes (ADS-1168)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [petRow({ medical_notes: 'sensitive', behavioral_notes: 'sensitive' })],
    });
    const res = await listPets(mocks.deps, null, { limit: 2 } as never);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    // Anonymous is a non-privileged public browse: terminal + archived hidden.
    expect(sql).toMatch(/status NOT IN/);
    expect(sql).toMatch(/archived = false/);
    expect(params).toEqual(expect.arrayContaining(['adopted', 'deceased', 'not_available']));
    const extra = JSON.parse(res.pets[0].extraJson) as Record<string, unknown>;
    expect(extra.medicalNotes).toBeUndefined();
    expect(extra.behavioralNotes).toBeUndefined();
  });
});

// --- listBreeds ------------------------------------------------------

describe('listBreeds', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it('rejects a caller without pets.read', async () => {
    await expect(listBreeds(mocks.deps, SERVICE_NOTIFICATIONS, {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('returns breed names filtered by species', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ name: 'Beagle' }, { name: 'Collie' }],
    });
    const res = await listBreeds(mocks.deps, ADOPTER, { species: 'dog' });
    expect(res.breeds).toEqual(['Beagle', 'Collie']);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    expect(sql).toContain('WHERE species = $1');
    expect(mocks.poolMock.query.mock.calls[0][1]).toEqual(['dog']);
  });

  it('lists across all species when none is given', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ name: 'Beagle' }] });
    const res = await listBreeds(mocks.deps, ADOPTER, {});
    expect(res.breeds).toEqual(['Beagle']);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    expect(sql).toContain('SELECT DISTINCT name');
  });

  it('lets an anonymous visitor list breeds for the browse filter (ADS-1168)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ name: 'Beagle' }] });
    const res = await listBreeds(mocks.deps, null, {});
    expect(res.breeds).toEqual(['Beagle']);
  });

  it('rejects an unknown species', async () => {
    await expect(listBreeds(mocks.deps, ADOPTER, { species: 'dragon' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });
});

// --- getSimilarPets --------------------------------------------------

describe('getSimilarPets', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it('requires a pet_id', async () => {
    await expect(
      getSimilarPets(mocks.deps, ADOPTER, { petId: '', limit: 0 })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a caller without pets.read', async () => {
    await expect(
      getSimilarPets(mocks.deps, SERVICE_NOTIFICATIONS, { petId: 'pet-1', limit: 0 })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('404s when the source pet is missing', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      getSimilarPets(mocks.deps, ADOPTER, { petId: 'ghost', limit: 0 })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('returns same-type available pets via the public projection', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [petRow({ pet_id: 'pet-1', type: 'dog', breed_id: 'b-1' })] })
      .mockResolvedValueOnce({
        rows: [
          petRow({ pet_id: 'pet-2', medical_notes: 'sensitive', behavioral_notes: 'sensitive' }),
        ],
      });
    const res = await getSimilarPets(mocks.deps, ADOPTER, { petId: 'pet-1', limit: 0 });
    expect(res.pets).toHaveLength(1);
    expect(res.pets[0].petId).toBe('pet-2');
    // Public projection strips internal notes.
    const extra = JSON.parse(res.pets[0].extraJson) as Record<string, unknown>;
    expect(extra.medicalNotes).toBeUndefined();
    // Similar query params: [sourceId, type, breedId, limit(default 6)].
    expect(mocks.poolMock.query.mock.calls[1][1]).toEqual(['pet-1', 'dog', 'b-1', 6]);
  });

  it('clamps the limit to the maximum', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [petRow()] })
      .mockResolvedValueOnce({ rows: [] });
    await getSimilarPets(mocks.deps, ADOPTER, { petId: 'pet-1', limit: 500 });
    expect(mocks.poolMock.query.mock.calls[1][1]?.[3]).toBe(24);
  });

  // ADS-1210: the source-pet visibility gate must match getPet so the
  // endpoint can't be used as an existence oracle for hidden/archived pets.
  it('404s for an anonymous visitor when the source pet is in a hidden status', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ status: 'adopted' })] });
    await expect(
      getSimilarPets(mocks.deps, null, { petId: 'pet-1', limit: 0 })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // The gate short-circuits before the similar-pets query runs.
    expect(mocks.poolMock.query).toHaveBeenCalledTimes(1);
  });

  it('404s for an anonymous visitor when the source pet is archived', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ archived: true })] });
    await expect(
      getSimilarPets(mocks.deps, null, { petId: 'pet-1', limit: 0 })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(mocks.poolMock.query).toHaveBeenCalledTimes(1);
  });

  it('404s for a non-privileged adopter when the source pet is hidden', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ status: 'not_available' })] });
    await expect(
      getSimilarPets(mocks.deps, ADOPTER, { petId: 'pet-1', limit: 0 })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(mocks.poolMock.query).toHaveBeenCalledTimes(1);
  });

  it('still serves similar pets to owning-rescue staff for a hidden source', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [petRow({ status: 'adopted', breed_id: 'b-1' })] })
      .mockResolvedValueOnce({ rows: [petRow({ pet_id: 'pet-2' })] });
    const res = await getSimilarPets(mocks.deps, STAFF, { petId: 'pet-1', limit: 0 });
    expect(res.pets).toHaveLength(1);
    expect(res.pets[0].petId).toBe('pet-2');
  });

  it('still serves similar pets to an anonymous visitor for an available source', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [petRow({ breed_id: 'b-1' })] })
      .mockResolvedValueOnce({ rows: [petRow({ pet_id: 'pet-2' })] });
    const res = await getSimilarPets(mocks.deps, null, { petId: 'pet-1', limit: 0 });
    expect(res.pets).toHaveLength(1);
    expect(res.pets[0].petId).toBe('pet-2');
  });
});

// --- updatePet -------------------------------------------------------

describe('updatePet', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('NOT_FOUND when the pet is gone', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      updatePet(mocks.deps, STAFF, { petId: 'ghost', name: 'x' } as never)
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('PERMISSION_DENIED once the caller was removed from the rescue that owns the pet', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    mocks.rescueClient.listStaffMembers.mockResolvedValue({ staffMembers: [] });
    await expect(
      updatePet(mocks.deps, STAFF, { petId: 'pet-1', name: 'x' } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('PERMISSION_DENIED for staff at a different rescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    await expect(
      updatePet(mocks.deps, OTHER_STAFF, { petId: 'pet-1', name: 'x' } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('PERMISSION_DENIED for a no-rescue (orphan) pet unless super_admin', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ rescue_id: null })] });
    // Staff with pets.update but the pet has no rescue scope — must NOT
    // fall through to an unscoped permission pass.
    await expect(
      updatePet(mocks.deps, STAFF, { petId: 'pet-1', name: 'x' } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('lets super_admin update a no-rescue (orphan) pet', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ rescue_id: null })] });
    mocks.clientMock.query.mockResolvedValue({ rows: [petRow({ rescue_id: null, name: 'x' })] });
    const res = await updatePet(mocks.deps, SUPER_ADMIN, { petId: 'pet-1', name: 'x' } as never);
    expect(res.pet?.name).toBe('x');
  });

  it('no-ops (returns current row, no write) when no fields supplied', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    const res = await updatePet(mocks.deps, STAFF, { petId: 'pet-1' } as never);
    expect(res.pet?.name).toBe('Rex');
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('lets a platform admin (pets.manage:any) update a pet at any rescue + write archived', async () => {
    // Pet belongs to RESCUE_ID; the admin is bound to no rescue but holds
    // pets.manage:any, so the rescue-scope check is bypassed.
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    let updateSql = '';
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (sql.trim().startsWith('UPDATE')) {
        updateSql = sql;
      }
      return { rows: [petRow({ archived: true })] };
    });

    const res = await updatePet(mocks.deps, PLATFORM_ADMIN, {
      petId: 'pet-1',
      archived: true,
    } as never);

    expect(res.pet?.archived).toBe(true);
    expect(updateSql).toMatch(/archived = \$1/);
  });

  it('PERMISSION_DENIED when rescue staff try to feature a pet (admins decide featuring)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    await expect(
      updatePet(mocks.deps, STAFF, { petId: 'pet-1', featured: true } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('lets a platform admin feature a pet', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    let updateSql = '';
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (sql.trim().startsWith('UPDATE')) {
        updateSql = sql;
      }
      return { rows: [petRow({ featured: true })] };
    });

    const res = await updatePet(mocks.deps, PLATFORM_ADMIN, {
      petId: 'pet-1',
      featured: true,
    } as never);

    expect(res.pet?.featured).toBe(true);
    expect(updateSql).toMatch(/featured = \$1/);
  });

  it('writes only the supplied fields + publishes pets.updated after commit', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    const order: string[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      // event_outbox queries are withTransaction's outbox plumbing, not the
      // handler's own SQL — skip them so the verb order reflects the handler.
      if (!sql.includes('event_outbox')) {
        order.push(sql.trim().split(/\s+/)[0]);
      }
      return { rows: [petRow({ name: 'Rexy' })] };
    });
    mocks.natsMock.publish.mockImplementation(() => order.push('NATS_PUBLISH'));

    const res = await updatePet(mocks.deps, STAFF, { petId: 'pet-1', name: 'Rexy' } as never);
    expect(res.pet?.name).toBe('Rexy');
    expect(order).toEqual(['BEGIN', 'UPDATE', 'COMMIT', 'NATS_PUBLISH']);
    // calls[0] is the transaction's own BEGIN; the UPDATE is calls[1].
    const updateSql = mocks.clientMock.query.mock.calls[1][0] as string;
    expect(updateSql).toMatch(/name = \$1/);
    expect(updateSql).toMatch(/version = version \+ 1/);
  });

  it('publishes pets.updated with a deterministic id keyed on the new version', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ version: 4 })] });
    mocks.clientMock.query.mockResolvedValue({ rows: [petRow({ name: 'Rexy', version: 5 })] });

    await updatePet(mocks.deps, STAFF, { petId: 'pet-1', name: 'Rexy' } as never);

    const event = mocks.natsMock.publish.mock.calls[0][0] as string;
    // JetStream Nats-Msg-Id derives from the event id — it must be
    // deterministic (aggregateId:version) so a retried publish dedups.
    expect(event).toBe('pets.updated');
    // The DomainEvent.id is passed via the publish options (3rd arg).
    const opts = mocks.natsMock.publish.mock.calls[0][2] as { msgID?: string } | undefined;
    expect(opts?.msgID).toBe('pets.updated.pet-1.5');
  });

  it("carries the pet's current type and breed on pets.updated so consumers can keep copies current", async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ version: 4 })] });
    mocks.clientMock.query.mockResolvedValue({
      rows: [petRow({ type: 'cat', extra_json: { breed: 'Maine Coon' }, version: 5 })],
    });

    await updatePet(mocks.deps, STAFF, { petId: 'pet-1', name: 'Rexy' } as never);

    const data = mocks.natsMock.publish.mock.calls[0][1] as Uint8Array | string;
    const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
    expect(JSON.parse(text).payload).toMatchObject({
      petId: 'pet-1',
      type: 'cat',
      breed: 'Maine Coon',
      version: 5,
    });
  });

  it('stores the canonical image list on update: bare `images` folded into image_urls', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] }); // fetchPet
    let storedExtra = '';
    mocks.clientMock.query.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.includes('UPDATE pets.pets')) {
        storedExtra = params[0] as string;
      }
      return { rows: [petRow()] };
    });

    await updatePet(mocks.deps, STAFF, {
      petId: 'pet-1',
      extraJson: JSON.stringify({ images: ['/b.jpg'], color: 'brown' }),
    } as never);

    expect(JSON.parse(storedExtra)).toEqual({ image_urls: ['/b.jpg'], color: 'brown' });
  });

  it('writes + publishes pets.updated for an extraJson-only update (image add) (ADS-1155)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] }); // fetchPet
    const order: string[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (!sql.includes('event_outbox')) {
        order.push(sql.trim().split(/\s+/)[0]);
      }
      return { rows: [petRow({ extra_json: { image_urls: ['/a.jpg'] } })] };
    });
    mocks.natsMock.publish.mockImplementation(() => order.push('NATS_PUBLISH'));

    const res = await updatePet(mocks.deps, STAFF, {
      petId: 'pet-1',
      extraJson: JSON.stringify({ image_urls: ['/a.jpg'] }),
    } as never);

    // An extra_json-only update is a real state change — it must write + emit.
    expect(order).toEqual(['BEGIN', 'UPDATE', 'COMMIT', 'NATS_PUBLISH']);
    const updateSql = mocks.clientMock.query.mock.calls[1][0] as string;
    expect(updateSql).toMatch(/extra_json = \$1::jsonb/);
    const extra = JSON.parse(res.pet?.extraJson ?? '') as Record<string, unknown>;
    expect(extra.image_urls).toEqual(['/a.jpg']);
  });

  it('rejects an unsafe image url in extra_json.image_urls (ADS-1343)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] }); // fetchPet

    await expect(
      updatePet(mocks.deps, STAFF, {
        petId: 'pet-1',
        extraJson: JSON.stringify({ image_urls: ['javascript:alert(1)'] }),
      } as never)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  describe('breed names', () => {
    const BREED_ID = '11111111-1111-4111-8111-111111111111';

    it('writes the breed_id the name resolves to, matched on the existing pet type', async () => {
      mocks.poolMock.query
        .mockResolvedValueOnce({ rows: [petRow({ type: 'cat' })] }) // fetchPet
        .mockResolvedValueOnce({ rows: [{ breed_id: BREED_ID }] }); // breed lookup
      mocks.clientMock.query.mockResolvedValue({ rows: [petRow({ breed_id: BREED_ID })] });

      const res = await updatePet(mocks.deps, STAFF, {
        petId: 'pet-1',
        breedName: 'Domestic Shorthair',
      } as never);

      expect(res.pet?.breedId).toBe(BREED_ID);
      expect(mocks.poolMock.query).toHaveBeenLastCalledWith(
        expect.stringContaining('pets.breeds'),
        ['cat', 'Domestic Shorthair']
      );
      const updateSql = mocks.clientMock.query.mock.calls[1][0] as string;
      const updateParams = mocks.clientMock.query.mock.calls[1][1] as unknown[];
      expect(updateSql).toMatch(/breed_id = \$1/);
      expect(updateParams[0]).toBe(BREED_ID);
    });

    it('resolves the secondary breed name too', async () => {
      mocks.poolMock.query
        .mockResolvedValueOnce({ rows: [petRow()] })
        .mockResolvedValueOnce({ rows: [{ breed_id: BREED_ID }] });
      mocks.clientMock.query.mockResolvedValue({ rows: [petRow()] });

      await updatePet(mocks.deps, STAFF, { petId: 'pet-1', secondaryBreedName: 'Poodle' } as never);

      const updateSql = mocks.clientMock.query.mock.calls[1][0] as string;
      expect(updateSql).toMatch(/secondary_breed_id = \$1/);
      expect((mocks.clientMock.query.mock.calls[1][1] as unknown[])[0]).toBe(BREED_ID);
    });

    it('rejects an unknown breed name with INVALID_ARGUMENT and writes nothing', async () => {
      mocks.poolMock.query
        .mockResolvedValueOnce({ rows: [petRow()] })
        .mockResolvedValueOnce({ rows: [] });

      await expect(
        updatePet(mocks.deps, STAFF, { petId: 'pet-1', breedName: 'Space Dog' } as never)
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      expect(mocks.clientMock.query).not.toHaveBeenCalled();
    });

    // A pet saved before breed names were validated can carry a free-text
    // breed ("Lab cross") that is not in pets.breeds. The rescue app re-sends
    // the stored name on every save, so an edit that does not touch the breed
    // must not start failing.
    describe('a free-text breed stored before names were validated', () => {
      const legacyPet = (extra: Record<string, unknown>) =>
        petRow({ extra_json: extra, breed_id: null });

      it('lets the unchanged name through and leaves the breed columns alone', async () => {
        mocks.poolMock.query
          .mockResolvedValueOnce({ rows: [legacyPet({ breed: 'Lab cross' })] }) // fetchPet
          .mockResolvedValueOnce({ rows: [] }); // breed lookup: not in the catalogue
        mocks.clientMock.query.mockResolvedValue({ rows: [petRow({ name: 'Rexy' })] });

        const res = await updatePet(mocks.deps, STAFF, {
          petId: 'pet-1',
          name: 'Rexy',
          breedName: 'lab CROSS',
        } as never);

        expect(res.pet?.name).toBe('Rexy');
        const updateSql = mocks.clientMock.query.mock.calls[1][0] as string;
        const setClause = updateSql.slice(0, updateSql.indexOf('WHERE'));
        expect(setClause).not.toMatch(/breed_id/);
      });

      it('does the same for a legacy secondary breed sent under either key', async () => {
        mocks.poolMock.query
          .mockResolvedValueOnce({ rows: [legacyPet({ secondaryBreed: 'Mix' })] })
          .mockResolvedValueOnce({ rows: [] });
        mocks.clientMock.query.mockResolvedValue({ rows: [petRow({ name: 'Rexy' })] });

        await expect(
          updatePet(mocks.deps, STAFF, {
            petId: 'pet-1',
            name: 'Rexy',
            secondaryBreedName: 'Mix',
          } as never)
        ).resolves.toBeDefined();
      });

      it('still rejects a different unknown name', async () => {
        mocks.poolMock.query
          .mockResolvedValueOnce({ rows: [legacyPet({ breed: 'Lab cross' })] })
          .mockResolvedValueOnce({ rows: [] });

        await expect(
          updatePet(mocks.deps, STAFF, { petId: 'pet-1', breedName: 'Space Dog' } as never)
        ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
        expect(mocks.clientMock.query).not.toHaveBeenCalled();
      });

      it('still backfills the breed_id when the stored name is in the catalogue', async () => {
        mocks.poolMock.query
          .mockResolvedValueOnce({ rows: [legacyPet({ breed: 'Poodle' })] })
          .mockResolvedValueOnce({ rows: [{ breed_id: BREED_ID }] });
        mocks.clientMock.query.mockResolvedValue({ rows: [petRow({ breed_id: BREED_ID })] });

        await updatePet(mocks.deps, STAFF, { petId: 'pet-1', breedName: 'Poodle' } as never);

        expect((mocks.clientMock.query.mock.calls[1][1] as unknown[])[0]).toBe(BREED_ID);
      });
    });

    it('lets an explicit breed_id win over a name, without a lookup', async () => {
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
      mocks.clientMock.query.mockResolvedValue({ rows: [petRow()] });

      await updatePet(mocks.deps, STAFF, {
        petId: 'pet-1',
        breedId: BREED_ID,
        breedName: 'Something Else',
      } as never);

      expect(mocks.poolMock.query).toHaveBeenCalledTimes(1); // fetchPet only
      expect((mocks.clientMock.query.mock.calls[1][1] as unknown[])[0]).toBe(BREED_ID);
    });
  });
});

// --- updatePetStatus -------------------------------------------------

describe('updatePetStatus', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('INVALID_ARGUMENT on missing pet_id or UNSPECIFIED to_status', async () => {
    await expect(
      updatePetStatus(mocks.deps, STAFF, {
        petId: '',
        toStatus: PetsV1.PetStatus.PET_STATUS_PENDING,
      } as never)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    await expect(
      updatePetStatus(mocks.deps, STAFF, {
        petId: 'pet-1',
        toStatus: PetsV1.PetStatus.PET_STATUS_UNSPECIFIED,
      } as never)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('PERMISSION_DENIED, with no write and no event, when the rescue is no longer verified', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ status: 'available' })] });
    mocks.rescueClient.getRescue.mockRejectedValue({ code: 5 });
    await expect(
      updatePetStatus(mocks.deps, STAFF, {
        petId: 'pet-1',
        toStatus: PetsV1.PetStatus.PET_STATUS_PENDING,
      } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('PERMISSION_DENIED, with no write and no event, once the caller was removed from the rescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ status: 'available' })] });
    mocks.rescueClient.listStaffMembers.mockResolvedValue({ staffMembers: [] });
    await expect(
      updatePetStatus(mocks.deps, STAFF, {
        petId: 'pet-1',
        toStatus: PetsV1.PetStatus.PET_STATUS_PENDING,
      } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  describe('plan limit on active pets', () => {
    const relist = (from: string, activeCount: number) => {
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ status: from })] });
      mocks.clientMock.query.mockImplementation(async (sql: string) => {
        if (/active_count/.test(sql)) {
          return { rows: [{ active_count: activeCount }] };
        }
        return { rows: [petRow({ status: /FOR UPDATE/.test(sql) ? from : 'available' })] };
      });
      return updatePetStatus(mocks.deps, STAFF, {
        petId: 'pet-1',
        toStatus: PetsV1.PetStatus.PET_STATUS_AVAILABLE,
      } as never);
    };
    const wroteStatus = () =>
      mocks.clientMock.query.mock.calls.some(([sql]) => String(sql).includes('UPDATE pets.pets'));

    it('refuses to re-list a withdrawn pet when the rescue is at its limit', async () => {
      await expect(relist('not_available', 25)).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
        message: 'plan_limit_reached:active_pets',
      });
      expect(wroteStatus()).toBe(false);
      expect(mocks.natsMock.publish).not.toHaveBeenCalled();
    });

    it('re-lists a withdrawn pet while the rescue is under its limit', async () => {
      const res = await relist('not_available', 24);
      expect(res.pet?.status).toBe(PetsV1.PetStatus.PET_STATUS_AVAILABLE);
    });

    it('lets a pet that already counts as active change status at the limit', async () => {
      const res = await relist('pending', 25);
      expect(res.pet?.status).toBe(PetsV1.PetStatus.PET_STATUS_AVAILABLE);
    });
  });

  it('rejects an illegal transition (available → adopted)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ status: 'available' })] });
    await expect(
      updatePetStatus(mocks.deps, STAFF, {
        petId: 'pet-1',
        toStatus: PetsV1.PetStatus.PET_STATUS_ADOPTED,
      } as never)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('appends the transition row + updates status + publishes pets.statusChanged after commit', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ status: 'available' })] });
    const order: string[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      // event_outbox queries are withTransaction's outbox plumbing, not the
      // handler's own SQL — skip them so the verb order reflects the handler.
      if (!sql.includes('event_outbox')) {
        order.push(sql.trim().split(/\s+/)[0]);
      }
      // The in-transaction lock read still sees `available`; the UPDATE
      // returns the post-write `pending` row.
      if (/FOR UPDATE/.test(sql)) {
        return { rows: [petRow({ status: 'available' })] };
      }
      return { rows: [petRow({ status: 'pending' })] };
    });
    mocks.natsMock.publish.mockImplementation(() => order.push('NATS_PUBLISH'));

    const res = await updatePetStatus(mocks.deps, STAFF, {
      petId: 'pet-1',
      toStatus: PetsV1.PetStatus.PET_STATUS_PENDING,
      reason: 'application opened',
    } as never);

    expect(res.pet?.status).toBe(PetsV1.PetStatus.PET_STATUS_PENDING);
    expect(res.transition?.fromStatus).toBe(PetsV1.PetStatus.PET_STATUS_AVAILABLE);
    expect(res.transition?.toStatus).toBe(PetsV1.PetStatus.PET_STATUS_PENDING);
    // BEGIN → SELECT … FOR UPDATE (lock + re-validate) → INSERT transition →
    // UPDATE pet → COMMIT → publish
    // statusChanged + actionTaken, both after COMMIT
    expect(order).toEqual([
      'BEGIN',
      'SELECT',
      'INSERT',
      'UPDATE',
      'COMMIT',
      'NATS_PUBLISH',
      'NATS_PUBLISH',
    ]);
  });

  it('audits the transition as pets.actionTaken with a per-transition id', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ status: 'available' })] });
    mocks.clientMock.query.mockImplementation(async (sql: string) =>
      /FOR UPDATE/.test(sql)
        ? { rows: [petRow({ status: 'available' })] }
        : { rows: [petRow({ status: 'pending' })] }
    );

    const res = await updatePetStatus(mocks.deps, STAFF, {
      petId: 'pet-1',
      toStatus: PetsV1.PetStatus.PET_STATUS_PENDING,
      reason: 'application opened',
    } as never);

    const [event] = publishedOn(mocks, 'pets.actionTaken');
    expect(event.id).toBe(`pets.actionTaken.updateStatus.pet-1.${res.transition?.transitionId}`);
    expect(event.payload).toMatchObject({
      eventId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      ),
      service: 'service.pets',
      subject: 'pets.actionTaken',
      aggregateType: 'pet',
      aggregateId: 'pet-1',
      actorUserId: STAFF.userId,
      action: 'updateStatus',
      outcome: 'success',
      payload: {
        rescueId: RESCUE_ID,
        fromStatus: 'available',
        toStatus: 'pending',
        reason: 'application opened',
      },
    });
  });

  it('does not audit when the transaction rolls back', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ status: 'available' })] });
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (/FOR UPDATE/.test(sql)) {
        return { rows: [petRow({ status: 'available' })] };
      }
      if (/UPDATE pets\.pets/.test(sql)) {
        throw new Error('boom');
      }
      return { rows: [] };
    });

    await expect(
      updatePetStatus(mocks.deps, STAFF, {
        petId: 'pet-1',
        toStatus: PetsV1.PetStatus.PET_STATUS_PENDING,
      } as never)
    ).rejects.toThrow('boom');

    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('PERMISSION_DENIED for staff at a different rescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    await expect(
      updatePetStatus(mocks.deps, OTHER_STAFF, {
        petId: 'pet-1',
        toStatus: PetsV1.PetStatus.PET_STATUS_PENDING,
      } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('locks the pet row FOR UPDATE inside the transaction before transitioning', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ status: 'available' })] });
    const sqls: string[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      sqls.push(sql);
      // The in-transaction lock read returns the current (still available) row.
      if (/FOR UPDATE/.test(sql)) {
        return { rows: [petRow({ status: 'available' })] };
      }
      return { rows: [petRow({ status: 'pending' })] };
    });

    await updatePetStatus(mocks.deps, STAFF, {
      petId: 'pet-1',
      toStatus: PetsV1.PetStatus.PET_STATUS_PENDING,
    } as never);

    // A SELECT ... FOR UPDATE must run inside the txn (after BEGIN) so two
    // concurrent transitions serialise on the row lock rather than both
    // validating against a stale pre-transaction read.
    expect(sqls.some(s => /SELECT[\s\S]*FOR UPDATE/.test(s))).toBe(true);
  });

  it('re-validates the transition against the locked row (loses a concurrent race)', async () => {
    // Pre-transaction read sees `available` → pending looks legal.
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ status: 'available' })] });
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      // But by the time we lock the row, a concurrent commit moved it to
      // `adopted` — available is no longer reachable, so pending is illegal.
      if (/FOR UPDATE/.test(sql)) {
        return { rows: [petRow({ status: 'adopted' })] };
      }
      return { rows: [petRow()] };
    });

    await expect(
      updatePetStatus(mocks.deps, STAFF, {
        petId: 'pet-1',
        toStatus: PetsV1.PetStatus.PET_STATUS_PENDING,
      } as never)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});

// --- deletePet -------------------------------------------------------

describe('deletePet', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('soft-deletes + publishes pets.deleted after commit', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    const order: string[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      // event_outbox queries are withTransaction's outbox plumbing, not the
      // handler's own SQL — skip them so the verb order reflects the handler.
      if (!sql.includes('event_outbox')) {
        order.push(sql.trim().split(/\s+/)[0]);
      }
      return { rows: [] };
    });
    mocks.natsMock.publish.mockImplementation(() => order.push('NATS_PUBLISH'));

    const res = await deletePet(mocks.deps, STAFF, { petId: 'pet-1' });
    expect(res.deleted).toBe(true);
    // pets.deleted + pets.actionTaken, both after COMMIT
    expect(order).toEqual(['BEGIN', 'UPDATE', 'COMMIT', 'NATS_PUBLISH', 'NATS_PUBLISH']);
    // calls[0] is the transaction's own BEGIN; the UPDATE is calls[1].
    const sql = mocks.clientMock.query.mock.calls[1][0] as string;
    expect(sql).toMatch(/deleted_at = now\(\)/);
  });

  it('audits the delete as pets.actionTaken, unique per occurrence', async () => {
    mocks.poolMock.query.mockResolvedValue({ rows: [petRow()] });
    mocks.clientMock.query.mockResolvedValue({ rows: [] });

    await deletePet(mocks.deps, STAFF, { petId: 'pet-1' });
    await deletePet(mocks.deps, STAFF, { petId: 'pet-1' });

    const [first, second] = publishedOn(mocks, 'pets.actionTaken');
    expect(first.payload).toMatchObject({
      eventId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      ),
      service: 'service.pets',
      aggregateType: 'pet',
      aggregateId: 'pet-1',
      actorUserId: STAFF.userId,
      action: 'delete',
      outcome: 'success',
      payload: { rescueId: RESCUE_ID, reason: null },
    });
    expect(first.id).not.toBe(second.id);
  });

  describe('deletion reason', () => {
    const deleteUpdate = () => {
      const call = mocks.clientMock.query.mock.calls.find(([sql]) =>
        /deleted_at = now\(\)/.test(String(sql))
      );
      return { sql: String(call?.[0]), params: call?.[1] as unknown[] };
    };

    beforeEach(() => {
      mocks.poolMock.query.mockResolvedValue({ rows: [petRow()] });
      mocks.clientMock.query.mockResolvedValue({ rows: [] });
    });

    it('stores the reason on the pet row and in the audit event', async () => {
      await deletePet(mocks.deps, STAFF, { petId: 'pet-1', reason: 'Rehomed privately' });

      const { sql, params } = deleteUpdate();
      expect(sql).toMatch(/deletion_reason = \$\d/);
      expect(params).toContain('Rehomed privately');
      const [audit] = publishedOn(mocks, 'pets.actionTaken');
      expect(audit.payload).toMatchObject({
        payload: { rescueId: RESCUE_ID, reason: 'Rehomed privately' },
      });
    });

    it('trims surrounding whitespace from the reason', async () => {
      await deletePet(mocks.deps, STAFF, { petId: 'pet-1', reason: '  Duplicate listing \n' });

      expect(deleteUpdate().params).toContain('Duplicate listing');
      const [audit] = publishedOn(mocks, 'pets.actionTaken');
      expect(audit.payload).toMatchObject({ payload: { reason: 'Duplicate listing' } });
    });

    it('records no reason when none is given', async () => {
      await deletePet(mocks.deps, STAFF, { petId: 'pet-1' });

      const [, reasonParam] = deleteUpdate().params;
      expect(reasonParam).toBeNull();
      const [audit] = publishedOn(mocks, 'pets.actionTaken');
      expect(audit.payload).toMatchObject({ payload: { rescueId: RESCUE_ID, reason: null } });
    });

    it('treats a blank reason as no reason', async () => {
      await deletePet(mocks.deps, STAFF, { petId: 'pet-1', reason: '   ' });

      const [, reasonParam] = deleteUpdate().params;
      expect(reasonParam).toBeNull();
      const [audit] = publishedOn(mocks, 'pets.actionTaken');
      expect(audit.payload).toMatchObject({ payload: { reason: null } });
    });

    it('accepts a reason of exactly 500 characters', async () => {
      const reason = 'a'.repeat(500);
      await deletePet(mocks.deps, STAFF, { petId: 'pet-1', reason });

      expect(deleteUpdate().params).toContain(reason);
    });

    it('rejects a reason over 500 characters without deleting or auditing', async () => {
      await expect(
        deletePet(mocks.deps, STAFF, { petId: 'pet-1', reason: 'a'.repeat(501) })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });

      expect(mocks.clientMock.query).not.toHaveBeenCalled();
      expect(mocks.natsMock.publish).not.toHaveBeenCalled();
    });
  });

  it('does not audit when the transaction rolls back', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (/deleted_at = now\(\)/.test(sql)) {
        throw new Error('boom');
      }
      return { rows: [] };
    });

    await expect(deletePet(mocks.deps, STAFF, { petId: 'pet-1' })).rejects.toThrow('boom');

    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('does not audit a delete refused for lack of permission', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    await expect(deletePet(mocks.deps, OTHER_STAFF, { petId: 'pet-1' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('PERMISSION_DENIED when the rescue that owns the pet is no longer verified', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    mocks.rescueClient.getRescue.mockRejectedValue({ code: 5 });
    await expect(deletePet(mocks.deps, STAFF, { petId: 'pet-1' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('PERMISSION_DENIED for staff at a different rescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    await expect(deletePet(mocks.deps, OTHER_STAFF, { petId: 'pet-1' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('lets a platform admin (pets.manage:any) delete a pet at any rescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow()] });
    mocks.clientMock.query.mockResolvedValue({ rows: [] });
    const res = await deletePet(mocks.deps, PLATFORM_ADMIN, { petId: 'pet-1' });
    expect(res.deleted).toBe(true);
  });

  it('PERMISSION_DENIED for a no-rescue (orphan) pet unless super_admin', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ rescue_id: null })] });
    await expect(deletePet(mocks.deps, STAFF, { petId: 'pet-1' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('lets super_admin soft-delete a no-rescue (orphan) pet', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [petRow({ rescue_id: null })] });
    mocks.clientMock.query.mockResolvedValue({ rows: [] });
    const res = await deletePet(mocks.deps, SUPER_ADMIN, { petId: 'pet-1' });
    expect(res.deleted).toBe(true);
  });
});

// --- getPetStats ----------------------------------------------------

describe('getPetStats', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects principals without pets.read', async () => {
    const noPermsAdopter: Principal = {
      userId: 'usr-noperms' as UserId,
      roles: ['adopter'],
      permissions: [],
    };
    await expect(getPetStats(mocks.deps, noPermsAdopter, {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('returns 0 counts when no rows in scope', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [] }) // status counts
      .mockResolvedValueOnce({ rows: [{ count: '0' }] }) // monthly
      .mockResolvedValueOnce({ rows: [{ avg_days: null }] }); // avg days

    const res = await getPetStats(mocks.deps, STAFF, {});
    expect(res).toEqual({
      total: 0,
      available: 0,
      pending: 0,
      adopted: 0,
      foster: 0,
      medicalHold: 0,
      behavioralHold: 0,
      notAvailable: 0,
      deceased: 0,
      monthlyAdoptions: 0,
      averageDaysToAdoption: 0,
    });
  });

  it('aggregates per-status counts + monthly + avg', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({
        rows: [
          { status: 'available', count: '10' },
          { status: 'pending', count: '3' },
          { status: 'adopted', count: '7' },
          { status: 'medical_hold', count: '2' },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ count: '4' }] })
      .mockResolvedValueOnce({ rows: [{ avg_days: '12.7' }] });

    const res = await getPetStats(mocks.deps, STAFF, {});
    expect(res.total).toBe(22);
    expect(res.available).toBe(10);
    expect(res.pending).toBe(3);
    expect(res.adopted).toBe(7);
    expect(res.medicalHold).toBe(2);
    expect(res.behavioralHold).toBe(0);
    expect(res.monthlyAdoptions).toBe(4);
    expect(res.averageDaysToAdoption).toBe(13); // rounded from 12.7
  });

  it('pins rescue staff to their own rescue, ignoring rescue_id_filter', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ count: '0' }] })
      .mockResolvedValueOnce({ rows: [{ avg_days: null }] });

    await getPetStats(mocks.deps, STAFF, { rescueIdFilter: 'rsc-other' });

    const statusCall = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(statusCall[1]).toEqual([RESCUE_ID]); // not 'rsc-other'
  });

  it('lets pets.read:any admin pass a rescue_id_filter', async () => {
    const adminAny: Principal = {
      userId: 'svc-admin' as UserId,
      roles: ['admin'],
      permissions: ['pets.read' as Permission, 'pets.read:any' as Permission],
    };
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ count: '0' }] })
      .mockResolvedValueOnce({ rows: [{ avg_days: null }] });

    await getPetStats(mocks.deps, adminAny, { rescueIdFilter: 'rsc-target' });
    const statusCall = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(statusCall[1]).toEqual(['rsc-target']);
  });

  it('platform-wide stats when admin omits rescue_id_filter', async () => {
    const adminAny: Principal = {
      userId: 'svc-admin' as UserId,
      roles: ['admin'],
      permissions: ['pets.read' as Permission, 'pets.read:any' as Permission],
    };
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ count: '0' }] })
      .mockResolvedValueOnce({ rows: [{ avg_days: null }] });

    await getPetStats(mocks.deps, adminAny, {});
    const statusCall = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(statusCall[1]).toEqual([]); // no rescue scope
  });

  it('rejects when caller has pets.read but no rescue scope and no :any', async () => {
    await expect(getPetStats(mocks.deps, ADOPTER, {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });
});

// --- getAdoptionTrend --------------------------------------------------

describe('getAdoptionTrend', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects principals without pets.read', async () => {
    const noPermsAdopter: Principal = {
      userId: 'usr-noperms' as UserId,
      roles: ['adopter'],
      permissions: [],
    };
    await expect(getAdoptionTrend(mocks.deps, noPermsAdopter, {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('rejects when caller has pets.read but no rescue scope and no :any', async () => {
    await expect(getAdoptionTrend(mocks.deps, ADOPTER, {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('rejects an invalid group_by value', async () => {
    await expect(
      getAdoptionTrend(mocks.deps, STAFF, { groupBy: 'fortnight' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('pins rescue staff to their own rescue and returns bucketed points', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [
        { date: new Date('2026-06-01T00:00:00Z'), count: '3' },
        { date: new Date('2026-06-02T00:00:00Z'), count: '5' },
      ],
    });

    const res = await getAdoptionTrend(mocks.deps, STAFF, {});

    const call = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(call[1]).toContain(RESCUE_ID);
    expect(res.points).toEqual([
      { date: '2026-06-01', count: 3 },
      { date: '2026-06-02', count: 5 },
    ]);
  });

  it('defaults group_by to day', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await getAdoptionTrend(mocks.deps, STAFF, {});
    const call = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(call[0]).toContain(`date_trunc('day', adopted_date)`);
  });

  it('applies a month bucket when requested', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await getAdoptionTrend(mocks.deps, STAFF, { groupBy: 'month' });
    const call = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(call[0]).toContain(`date_trunc('month', adopted_date)`);
  });

  it('lets pets.read:any admin pass rescue_id_filter or omit for platform-wide', async () => {
    const adminAny: Principal = {
      userId: 'svc-admin' as UserId,
      roles: ['admin'],
      permissions: ['pets.read' as Permission, 'pets.read:any' as Permission],
    };
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await getAdoptionTrend(mocks.deps, adminAny, { rescueIdFilter: 'rsc-target' });
    const call = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(call[1]).toContain('rsc-target');
  });

  it('applies start_date / end_date bounds when supplied', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await getAdoptionTrend(mocks.deps, STAFF, {
      startDate: '2026-01-01',
      endDate: '2026-06-01',
    });
    const call = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(call[1]).toContain('2026-01-01');
    expect(call[1]).toContain('2026-06-01');
  });
});

// --- getAdoptionsByType --------------------------------------------------

describe('getAdoptionsByType', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects principals without pets.read', async () => {
    const noPermsAdopter: Principal = {
      userId: 'usr-noperms' as UserId,
      roles: ['adopter'],
      permissions: [],
    };
    await expect(getAdoptionsByType(mocks.deps, noPermsAdopter, {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('rejects when caller has pets.read but no rescue scope and no :any', async () => {
    await expect(getAdoptionsByType(mocks.deps, ADOPTER, {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('pins rescue staff to their own rescue and maps db types to proto enum', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [
        { type: 'dog', count: '4' },
        { type: 'cat', count: '2' },
      ],
    });

    const res = await getAdoptionsByType(mocks.deps, STAFF, {});

    const call = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(call[1]).toContain(RESCUE_ID);
    expect(res.counts).toEqual([
      { type: PetsV1.PetType.PET_TYPE_DOG, count: 4 },
      { type: PetsV1.PetType.PET_TYPE_CAT, count: 2 },
    ]);
  });

  it('lets pets.read:any admin omit rescue scope for platform-wide counts', async () => {
    const adminAny: Principal = {
      userId: 'svc-admin' as UserId,
      roles: ['admin'],
      permissions: ['pets.read' as Permission, 'pets.read:any' as Permission],
    };
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await getAdoptionsByType(mocks.deps, adminAny, {});
    const call = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(call[1]).toEqual([]);
  });
});

// --- getTopRescuesByAdoptions --------------------------------------------

describe('getTopRescuesByAdoptions', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('requires pets.read:any — rescue staff with plain pets.read is rejected', async () => {
    await expect(getTopRescuesByAdoptions(mocks.deps, STAFF, { limit: 0 })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  const ADMIN_ANY: Principal = {
    userId: 'svc-admin' as UserId,
    roles: ['admin'],
    permissions: ['pets.read' as Permission, 'pets.read:any' as Permission],
  };

  it('defaults limit to 10', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await getTopRescuesByAdoptions(mocks.deps, ADMIN_ANY, { limit: 0 });
    const call = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(call[1]).toContain(10);
  });

  it('rejects a limit above 50', async () => {
    await expect(
      getTopRescuesByAdoptions(mocks.deps, ADMIN_ANY, { limit: 51 })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('returns rescues ranked by adoption count', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [
        { rescue_id: 'rsc-1', adoptions: '12' },
        { rescue_id: 'rsc-2', adoptions: '9' },
      ],
    });
    const res = await getTopRescuesByAdoptions(mocks.deps, ADMIN_ANY, { limit: 5 });
    expect(res.rescues).toEqual([
      { rescueId: 'rsc-1', adoptions: 12 },
      { rescueId: 'rsc-2', adoptions: 9 },
    ]);
  });

  it('applies start_date / end_date bounds when supplied', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await getTopRescuesByAdoptions(mocks.deps, ADMIN_ANY, {
      limit: 10,
      startDate: '2026-01-01',
      endDate: '2026-06-01',
    });
    const call = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(call[1]).toContain('2026-01-01');
    expect(call[1]).toContain('2026-06-01');
  });
});

// --- getTopBreedsByAdoptions ---------------------------------------------

describe('getTopBreedsByAdoptions', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects principals without pets.read', async () => {
    const noPermsAdopter: Principal = {
      userId: 'usr-noperms' as UserId,
      roles: ['adopter'],
      permissions: [],
    };
    await expect(
      getTopBreedsByAdoptions(mocks.deps, noPermsAdopter, { limit: 0 })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('rejects when caller has pets.read but no rescue scope and no :any', async () => {
    await expect(getTopBreedsByAdoptions(mocks.deps, ADOPTER, { limit: 0 })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('rejects a limit above 50', async () => {
    await expect(getTopBreedsByAdoptions(mocks.deps, STAFF, { limit: 51 })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('defaults limit to 10 and pins rescue staff to their own rescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await getTopBreedsByAdoptions(mocks.deps, STAFF, { limit: 0 });
    const call = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(call[1]).toContain(RESCUE_ID);
    expect(call[1]).toContain(10);
  });

  it('lets pets.read:any admin omit rescue scope for platform-wide counts', async () => {
    const adminAny: Principal = {
      userId: 'svc-admin' as UserId,
      roles: ['admin'],
      permissions: ['pets.read' as Permission, 'pets.read:any' as Permission],
    };
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await getTopBreedsByAdoptions(mocks.deps, adminAny, { limit: 0 });
    const call = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(call[1]).not.toContain(RESCUE_ID);
  });

  it('returns breeds ranked by adoption count with average adoption days', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [
        { breed: 'Labrador', count: '7', avg_days: '12.5' },
        { breed: 'Beagle', count: '3', avg_days: null },
      ],
    });
    const res = await getTopBreedsByAdoptions(mocks.deps, STAFF, { limit: 5 });
    expect(res.breeds).toEqual([
      { breed: 'Labrador', count: 7, averageAdoptionDays: 13 },
      { breed: 'Beagle', count: 3, averageAdoptionDays: 0 },
    ]);
  });

  it('applies start_date / end_date bounds when supplied', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await getTopBreedsByAdoptions(mocks.deps, STAFF, {
      limit: 10,
      startDate: '2026-01-01',
      endDate: '2026-06-01',
    });
    const call = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(call[1]).toContain('2026-01-01');
    expect(call[1]).toContain('2026-06-01');
  });
});

// --- listFavoriters --------------------------------------------------

describe('listFavoriters', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('returns the user_ids of every active favouriter for the pet', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ user_id: 'usr-1' }, { user_id: 'usr-2' }],
    });
    const res = await listFavoriters(mocks.deps, SERVICE_NOTIFICATIONS, { petId: 'pet-1' });
    expect(res.userIds).toEqual(['usr-1', 'usr-2']);

    const [sql, params] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    // Schema-qualified + filters out soft-deleted favourite rows.
    expect(sql).toMatch(/pets\.user_favorites/);
    expect(sql).toMatch(/pet_id = \$1/);
    expect(sql).toMatch(/deleted_at IS NULL/);
    expect(params).toEqual(['pet-1']);
  });

  it('returns an empty list when the pet has no favouriters', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    const res = await listFavoriters(mocks.deps, SERVICE_NOTIFICATIONS, { petId: 'pet-1' });
    expect(res.userIds).toEqual([]);
  });

  it('INVALID_ARGUMENT when pet_id is missing', async () => {
    await expect(
      listFavoriters(mocks.deps, SERVICE_NOTIFICATIONS, { petId: '' })
    ).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('PERMISSION_DENIED for a principal without pets.favoriters.list:any', async () => {
    const noPerms: Principal = {
      userId: 'usr-noperms' as UserId,
      roles: ['adopter'],
      permissions: [],
    };
    await expect(listFavoriters(mocks.deps, noPerms, { petId: 'pet-1' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  // ADS-922 regression: an ordinary adopter holds plain pets.read (every
  // adopter does — see the ADOPTER fixture) but must NOT be able to
  // enumerate who else favourited a pet.
  it('PERMISSION_DENIED for an adopter with only pets.read', async () => {
    await expect(listFavoriters(mocks.deps, ADOPTER, { petId: 'pet-1' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });
});

// --- getSearchSuggestions ---------------------------------------------

describe('getSearchSuggestions', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects a principal without pets.read', async () => {
    const noPerms: Principal = {
      userId: 'usr-noperms' as UserId,
      roles: ['adopter'],
      permissions: [],
    };
    await expect(
      getSearchSuggestions(mocks.deps, noPerms, { query: 'bu', limit: 0 })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('returns no suggestions for an empty query without hitting the DB', async () => {
    const res = await getSearchSuggestions(mocks.deps, ADOPTER, { query: '   ', limit: 0 });
    expect(res).toEqual({ suggestions: [] });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('maps matching pet names + breeds, ranked by count', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [
        { text: 'Buddy', category: 'pet_name', count: '3' },
        { text: 'Bulldog', category: 'breed', count: '1' },
      ],
    });

    const res = await getSearchSuggestions(mocks.deps, ADOPTER, { query: 'bu', limit: 0 });

    expect(res.suggestions).toEqual([
      { text: 'Buddy', category: 'pet_name', count: 3 },
      { text: 'Bulldog', category: 'breed', count: 1 },
    ]);
    const [sql, params] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/pets\.pets/);
    expect(sql).toMatch(/pets\.breeds/);
    // query is trimmed and turned into a prefix ILIKE pattern; limit
    // defaults to 8 when the request passes 0.
    expect(params).toEqual(['bu%', 8]);
  });

  it('escapes a literal "%" in the query instead of matching every name (ADS-1349)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await getSearchSuggestions(mocks.deps, ADOPTER, { query: '%', limit: 0 });
    const [, params] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    // Unescaped, '%' turns the prefix pattern into "match every pet name
    // / breed" — a full-catalogue enumeration. It must be bound as a
    // literal character, not a wildcard.
    expect(params).toEqual(['\\%%', 8]);
    expect(params[0]).not.toBe('%%');
  });

  it('escapes LIKE wildcards (% and _) anywhere in the query (ADS-1349)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await getSearchSuggestions(mocks.deps, ADOPTER, { query: 'la%b_rador', limit: 0 });
    const [, params] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual(['la\\%b\\_rador%', 8]);
  });

  it('rejects a limit above the max', async () => {
    await expect(
      getSearchSuggestions(mocks.deps, ADOPTER, { query: 'bu', limit: 21 })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('passes an explicit limit through', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await getSearchSuggestions(mocks.deps, ADOPTER, { query: 'bu', limit: 5 });
    const [, params] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual(['bu%', 5]);
  });
});

// --- getPetFacets ------------------------------------------------------

describe('getPetFacets', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  const emptyFacetRows = () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [] }) // status
      .mockResolvedValueOnce({ rows: [] }) // type
      .mockResolvedValueOnce({ rows: [] }); // size
  };

  it('rejects a principal without pets.read', async () => {
    const noPerms: Principal = {
      userId: 'usr-noperms' as UserId,
      roles: ['adopter'],
      permissions: [],
    };
    await expect(
      getPetFacets(mocks.deps, noPerms, PetsV1.GetPetFacetsRequest.fromPartial({}))
    ).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  // Unlike getPetStats, an unscoped adopter is allowed — facets power the
  // public browse/filter UI, not an admin dashboard, so it mirrors
  // listPets' scoping (no rescue-scope requirement) rather than
  // getPetStats' stricter rule.
  it('allows an adopter with no rescue scope (mirrors listPets, not getPetStats)', async () => {
    emptyFacetRows();
    await expect(
      getPetFacets(mocks.deps, ADOPTER, PetsV1.GetPetFacetsRequest.fromPartial({}))
    ).resolves.toEqual({
      facets: [
        { name: 'status', values: [] },
        { name: 'type', values: [] },
        { name: 'size', values: [] },
      ],
    });
  });

  it('scopes a public/adopter caller to visible statuses + non-archived pets', async () => {
    emptyFacetRows();
    await getPetFacets(mocks.deps, ADOPTER, PetsV1.GetPetFacetsRequest.fromPartial({}));

    const [statusSql, statusParams] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(statusSql).toMatch(/status NOT IN/);
    expect(statusSql).toMatch(/archived = false/);
    expect(statusParams).toEqual(['adopted', 'deceased', 'not_available']);
  });

  it('pins rescue staff to their own rescue, ignoring rescue_id_filter', async () => {
    emptyFacetRows();
    await getPetFacets(
      mocks.deps,
      STAFF,
      PetsV1.GetPetFacetsRequest.fromPartial({ rescueIdFilter: 'rsc-other' })
    );

    for (const call of mocks.poolMock.query.mock.calls) {
      const [, params] = call as [string, unknown[]];
      expect(params).toEqual([RESCUE_ID]); // not 'rsc-other'
    }
  });

  it('lets pets.read:any admin pass a rescue_id_filter', async () => {
    const adminAny: Principal = {
      userId: 'svc-admin' as UserId,
      roles: ['admin'],
      permissions: ['pets.read' as Permission, 'pets.read:any' as Permission],
    };
    emptyFacetRows();
    await getPetFacets(
      mocks.deps,
      adminAny,
      PetsV1.GetPetFacetsRequest.fromPartial({ rescueIdFilter: 'rsc-target' })
    );

    for (const call of mocks.poolMock.query.mock.calls) {
      const [, params] = call as [string, unknown[]];
      expect(params).toEqual(['rsc-target']);
    }
  });

  it("excludes each dimension's own filter but keeps the others", async () => {
    emptyFacetRows();
    await getPetFacets(mocks.deps, STAFF, {
      statusFilter: PetsV1.PetStatus.PET_STATUS_AVAILABLE,
      typeFilter: PetsV1.PetType.PET_TYPE_DOG,
      sizeFilter: PetsV1.PetSize.PET_SIZE_MEDIUM,
    });

    const [statusSql, statusParams] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    const [typeSql, typeParams] = mocks.poolMock.query.mock.calls[1] as [string, unknown[]];
    const [sizeSql, sizeParams] = mocks.poolMock.query.mock.calls[2] as [string, unknown[]];

    // status facet's own query excludes the status filter, but keeps type/size.
    expect(statusSql).toMatch(/GROUP BY status/);
    expect(statusParams).toEqual(['dog', 'medium', RESCUE_ID]);
    // type facet's own query excludes the type filter, but keeps status/size.
    expect(typeSql).toMatch(/GROUP BY type/);
    expect(typeParams).toEqual(['available', 'medium', RESCUE_ID]);
    // size facet's own query excludes the size filter, but keeps status/type.
    expect(sizeSql).toMatch(/GROUP BY size/);
    expect(sizeParams).toEqual(['available', 'dog', RESCUE_ID]);
  });

  it('aggregates GROUP BY rows into FacetCount entries', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({
        rows: [
          { value: 'available', count: '10' },
          { value: 'pending', count: '3' },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ value: 'dog', count: '8' }] })
      .mockResolvedValueOnce({ rows: [{ value: 'medium', count: '5' }] });

    const res = await getPetFacets(mocks.deps, STAFF, PetsV1.GetPetFacetsRequest.fromPartial({}));

    expect(res.facets).toEqual([
      {
        name: 'status',
        values: [
          { value: 'available', count: 10 },
          { value: 'pending', count: 3 },
        ],
      },
      { name: 'type', values: [{ value: 'dog', count: 8 }] },
      { name: 'size', values: [{ value: 'medium', count: 5 }] },
    ]);
  });
});

describe('HandlerError', () => {
  it('carries the code', () => {
    expect(new HandlerError('NOT_FOUND', 'x').code).toBe('NOT_FOUND');
  });
});

describe('getAdoptionStats', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  const SMALL_YOUNG_DOGS = {
    type: PetsV1.PetType.PET_TYPE_DOG,
    size: PetsV1.PetSize.PET_SIZE_SMALL,
    ageGroup: PetsV1.PetAgeGroup.PET_AGE_GROUP_YOUNG,
  };
  const LARGE_ADULT_CATS = {
    type: PetsV1.PetType.PET_TYPE_CAT,
    size: PetsV1.PetSize.PET_SIZE_LARGE,
    ageGroup: PetsV1.PetAgeGroup.PET_AGE_GROUP_ADULT,
  };

  it('rejects a principal without pets.read', async () => {
    const noPerms: Principal = {
      userId: 'usr-noperms' as UserId,
      roles: ['adopter'],
      permissions: [],
    };
    await expect(
      getAdoptionStats(mocks.deps, noPerms, { cohorts: [SMALL_YOUNG_DOGS] })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('returns sample counts and median days per cohort, in request order', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [
        { ord: 1, sample_count: '7', median_days: '12.5' },
        { ord: 2, sample_count: '0', median_days: '0' },
      ],
    });

    const res = await getAdoptionStats(mocks.deps, ADOPTER, {
      cohorts: [SMALL_YOUNG_DOGS, LARGE_ADULT_CATS],
    });

    expect(res.stats).toEqual([
      { cohort: SMALL_YOUNG_DOGS, sampleCount: 7, medianDays: 12.5 },
      { cohort: LARGE_ADULT_CATS, sampleCount: 0, medianDays: 0 },
    ]);
    expect(mocks.poolMock.query.mock.calls[0][1]).toEqual([
      ['dog', 'cat'],
      ['small', 'large'],
      ['young', 'adult'],
    ]);
  });

  it('returns nothing without touching the database when no cohorts are asked for', async () => {
    await expect(getAdoptionStats(mocks.deps, ADOPTER, { cohorts: [] })).resolves.toEqual({
      stats: [],
    });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('rejects a cohort with an unspecified dimension', async () => {
    await expect(
      getAdoptionStats(mocks.deps, ADOPTER, {
        cohorts: [{ ...SMALL_YOUNG_DOGS, size: PetsV1.PetSize.PET_SIZE_UNSPECIFIED }],
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it.each([
    ['type', PetsV1.PetType.UNRECOGNIZED],
    ['type', 999],
    ['size', PetsV1.PetSize.UNRECOGNIZED],
    ['size', 999],
    ['ageGroup', PetsV1.PetAgeGroup.UNRECOGNIZED],
    ['ageGroup', 999],
  ])('rejects an unrecognised %s value (%i) without querying', async (dimension, value) => {
    await expect(
      getAdoptionStats(mocks.deps, ADOPTER, {
        cohorts: [{ ...SMALL_YOUNG_DOGS, [dimension]: value }],
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('rejects more than 50 cohorts', async () => {
    await expect(
      getAdoptionStats(mocks.deps, ADOPTER, {
        cohorts: Array.from({ length: 51 }, () => SMALL_YOUNG_DOGS),
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});

// --- getAdoptionImpact -------------------------------------------------

describe('getAdoptionImpact', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects principals without pets.read', async () => {
    const noPermsAdopter: Principal = {
      userId: 'usr-noperms' as UserId,
      roles: ['adopter'],
      permissions: [],
    };
    await expect(getAdoptionImpact(mocks.deps, noPermsAdopter, {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('rejects a caller with pets.read but no rescue scope and no :any', async () => {
    await expect(getAdoptionImpact(mocks.deps, ADOPTER, {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('pins rescue staff to their own rescue and ignores a foreign rescue_id_filter', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ median_days: '12.5', returns: '2' }] });

    const res = await getAdoptionImpact(mocks.deps, STAFF, {
      rescueIdFilter: 'rsc-other',
      startDate: '2026-01-01',
      endDate: '2026-06-30',
    });

    const call = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(call[1]).toEqual([RESCUE_ID, '2026-01-01', '2026-06-30']);
    expect(res).toEqual({ medianDaysToAdoption: 12.5, returns: 2 });
  });

  it('lets pets.read:any pass a rescue_id_filter or go platform-wide', async () => {
    const adminAny: Principal = {
      userId: 'svc-admin' as UserId,
      roles: ['admin'],
      permissions: ['pets.read' as Permission, 'pets.read:any' as Permission],
    };
    mocks.poolMock.query.mockResolvedValue({ rows: [{ median_days: null, returns: '0' }] });

    await getAdoptionImpact(mocks.deps, adminAny, { rescueIdFilter: 'rsc-target' });
    await getAdoptionImpact(mocks.deps, adminAny, {});

    const [first, second] = mocks.poolMock.query.mock.calls as [string, unknown[]][];
    expect(first[1][0]).toBe('rsc-target');
    expect(second[1][0]).toBeNull();
  });

  it('returns no median (not 0) when nothing was adopted in the range', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ median_days: null, returns: '0' }] });

    const res = await getAdoptionImpact(mocks.deps, STAFF, {});

    expect(res.medianDaysToAdoption).toBeUndefined();
    expect(res.returns).toBe(0);
  });
});
