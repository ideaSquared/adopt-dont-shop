// The pets routes' response schemas are also their serialisers:
// fast-json-stringify drops any property a schema does not declare. These
// tests pin the exact set of fields each route sends for a fully populated pet
// (and waitlist entry), so a schema that forgets a field fails here instead of
// silently stripping it from the wire. The expected key lists are written out
// by hand, independent of pets.schemas.ts, from what the routes sent before the
// schemas moved to Zod.

import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApplicationsV1, PetsV1, type Pet } from '@adopt-dont-shop/proto';

import type { ApplicationsClient } from '../grpc-clients/applications-client.js';
import type { PetsClient } from '../grpc-clients/pets-client.js';
import type { RescueClient } from '../grpc-clients/rescue-client.js';

import { registerPetWaitlistRoutes } from './pet-waitlist.js';
import { registerPetsRoutes } from './pets.js';
import { stubClient } from '../../test/helpers/stub-client.js';

const STAFF = {
  'x-user-id': 'staff-1',
  'x-user-roles': 'rescue_staff',
  'x-rescue-id': 'rsc-1',
};

// Every proto field set, plus extra_json carrying the breed name, images and a
// long-tail field the view schema has never declared.
const FULL_PET: Pet = {
  petId: 'pet-1',
  name: 'Rex',
  rescueId: 'rsc-1',
  type: PetsV1.PetType.PET_TYPE_DOG,
  status: PetsV1.PetStatus.PET_STATUS_AVAILABLE,
  gender: PetsV1.PetGender.PET_GENDER_MALE,
  size: PetsV1.PetSize.PET_SIZE_LARGE,
  ageGroup: PetsV1.PetAgeGroup.PET_AGE_GROUP_ADULT,
  breedId: 'breed-1',
  secondaryBreedId: 'breed-2',
  shortDescription: 'Good boy',
  longDescription: 'A very good boy',
  ageYears: 4,
  ageMonths: 2,
  color: 'brown',
  archived: false,
  featured: true,
  priorityListing: true,
  adoptionFeeMinor: 12500,
  adoptionFeeCurrency: 'GBP',
  specialNeeds: false,
  houseTrained: true,
  temperamentJson: '["friendly"]',
  tagsJson: '["calm"]',
  extraJson: JSON.stringify({
    breed: 'Labrador',
    image_urls: ['/uploads/a.jpg', '/uploads/b.jpg'],
    good_with_children: true,
  }),
  viewCount: 10,
  favoriteCount: 3,
  applicationCount: 1,
  availableSince: '2026-05-01T00:00:00Z',
  adoptedDate: '2026-07-01T00:00:00Z',
  createdAt: '2026-06-01T00:00:00Z',
  updatedAt: '2026-06-02T00:00:00Z',
  maxOpenApplications: 5,
};

// What petToView + the response schema have always sent for FULL_PET.
const PET_VIEW_KEYS = [
  'adopted_date',
  'adoption_fee',
  'age_group',
  'age_months',
  'age_years',
  'application_count',
  'archived',
  'available_since',
  'breed',
  'color',
  'created_at',
  'favorite_count',
  'featured',
  'gender',
  'house_trained',
  'images',
  'long_description',
  'max_open_applications',
  'name',
  'pet_id',
  'priority_listing',
  'rescue_id',
  'short_description',
  'size',
  'special_needs',
  'status',
  'tags',
  'temperament',
  'type',
  'updated_at',
  'view_count',
];

const sortedKeys = (value: unknown): string[] =>
  typeof value === 'object' && value !== null ? Object.keys(value).sort() : [];

const expectFullPetView = (view: unknown, extraKeys: readonly string[] = []) => {
  expect(sortedKeys(view)).toEqual([...PET_VIEW_KEYS, ...extraKeys].sort());
  expect(view).toMatchObject({
    pet_id: 'pet-1',
    breed: 'Labrador',
    adoption_fee: '125.00',
    temperament: ['friendly'],
    tags: ['calm'],
    images: [
      { url: '/uploads/a.jpg', is_primary: true, order_index: 0 },
      { url: '/uploads/b.jpg', is_primary: false, order_index: 1 },
    ],
  });
};

describe('pets routes send every response field', () => {
  let app: FastifyInstance;
  const pets = {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateStatus: vi.fn(),
    delete: vi.fn(),
    getStats: vi.fn(),
    getPetFacets: vi.fn(),
    listUserFavorites: vi.fn(),
    listBreeds: vi.fn(),
    getSimilarPets: vi.fn(),
    recordPetView: vi.fn(),
    getFavoriteStatus: vi.fn(),
    addFavorite: vi.fn(),
    removeFavorite: vi.fn(),
  };
  const rescue = { get: vi.fn(), getRescueLocations: vi.fn() };

  beforeEach(async () => {
    vi.resetAllMocks();
    pets.list.mockResolvedValue({ pets: [FULL_PET], total: 1 });
    pets.get.mockResolvedValue({ pet: FULL_PET });
    pets.create.mockResolvedValue({ pet: FULL_PET });
    pets.update.mockResolvedValue({ pet: FULL_PET });
    pets.updateStatus.mockResolvedValue({ pet: FULL_PET });
    pets.listUserFavorites.mockResolvedValue({ pets: [FULL_PET] });
    pets.getSimilarPets.mockResolvedValue({ pets: [FULL_PET] });
    rescue.get.mockResolvedValue({ rescue: { rescueId: 'rsc-1', name: 'Happy Paws' } });
    rescue.getRescueLocations.mockResolvedValue({
      locations: [{ rescueId: 'rsc-1', latitude: 51.5, longitude: -0.12 }],
    });
    app = Fastify({ logger: false });
    await registerPetsRoutes(app, {
      client: stubClient<PetsClient>(pets),
      rescueClient: stubClient<RescueClient>(rescue),
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it('GET /api/v1/pets sends the pet view, rescue_name, distance and the pagination envelope', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/pets',
      headers: { 'x-client-location': '51.5074,-0.1278' },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { data: unknown[]; pagination: unknown };
    expect(sortedKeys(body)).toEqual(['data', 'pagination', 'success']);
    expectFullPetView(body.data[0], ['distance', 'rescue_name']);
    expect(body.data[0]).toMatchObject({ rescue_name: 'Happy Paws' });
    expect(body.pagination).toEqual({
      page: 1,
      limit: 20,
      total: 1,
      totalPages: 1,
      hasNext: false,
      hasPrev: false,
    });
  });

  it('GET /api/v1/pets/:id sends the pet view with distance', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/pets/pet-1',
      headers: { 'x-client-location': '51.5074,-0.1278' },
    });

    expect(res.statusCode).toBe(200);
    expectFullPetView((res.json() as { data: unknown }).data, ['distance']);
  });

  it.each([
    ['POST /api/v1/pets', 'POST', '/api/v1/pets', { name: 'Rex' }, 201],
    ['PATCH /api/v1/pets/:id', 'PATCH', '/api/v1/pets/pet-1', { name: 'Rex' }, 200],
    [
      'POST /api/v1/pets/:id/status',
      'POST',
      '/api/v1/pets/pet-1/status',
      { toStatus: 'available' },
      200,
    ],
  ] as const)('%s sends the full pet view', async (_label, method, url, payload, status) => {
    const res = await app.inject({ method, url, payload, headers: STAFF });

    expect(res.statusCode).toBe(status);
    const body = res.json() as { success: boolean; data: unknown };
    expect(sortedKeys(body)).toEqual(['data', 'success']);
    expectFullPetView(body.data);
  });

  it.each([
    ['POST', '/api/v1/pets/pet-1/images', { images: ['/uploads/c.jpg'] }],
    ['DELETE', '/api/v1/pets/pet-1/images?imageUrl=%2Fuploads%2Fb.jpg', undefined],
  ] as const)('%s %s also sends image_urls', async (method, url, payload) => {
    const res = await app.inject({ method, url, payload, headers: STAFF });

    expect(res.statusCode).toBe(200);
    const data = (res.json() as { data: unknown }).data;
    expectFullPetView(data, ['image_urls']);
    expect(data).toMatchObject({ image_urls: ['/uploads/a.jpg', '/uploads/b.jpg'] });
  });

  it('GET /api/v1/pets/favorites/user sends the pets and the page fields', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/pets/favorites/user',
      headers: STAFF,
    });

    const body = res.json() as { data: { pets: unknown[] } };
    expect(sortedKeys(body.data)).toEqual(['page', 'pets', 'total', 'totalPages']);
    expectFullPetView(body.data.pets[0]);
  });

  it('GET /api/v1/pets/:id/similar sends the pet view', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/pets/pet-1/similar' });

    expectFullPetView((res.json() as { data: unknown[] }).data[0]);
  });

  it('GET /api/v1/pets/stats passes every stats field through, including unlisted ones', async () => {
    const stats = {
      total: 9,
      available: 1,
      pending: 1,
      adopted: 1,
      foster: 1,
      medicalHold: 1,
      behavioralHold: 1,
      notAvailable: 1,
      deceased: 1,
      monthlyAdoptions: 1,
      averageDaysToAdoption: 12,
      fieldAddedLater: 7,
    };
    pets.getStats.mockResolvedValue(stats);

    const res = await app.inject({ method: 'GET', url: '/api/v1/pets/stats', headers: STAFF });

    expect(res.json()).toEqual({ success: true, data: stats });
  });

  it('GET /api/v1/pets/facets sends every facet field', async () => {
    const facets = [{ name: 'type', values: [{ value: 'dog', count: 2 }] }];
    pets.getPetFacets.mockResolvedValue({ facets });

    const res = await app.inject({ method: 'GET', url: '/api/v1/pets/facets', headers: STAFF });

    expect(res.json()).toEqual({ success: true, data: { facets } });
  });

  it('the small pets envelopes keep every field', async () => {
    pets.listBreeds.mockResolvedValue({ breeds: ['Labrador'] });
    pets.recordPetView.mockResolvedValue({ recorded: true });
    pets.getFavoriteStatus.mockResolvedValue({ isFavorite: true });
    pets.addFavorite.mockResolvedValue({ favorited: true });
    pets.removeFavorite.mockResolvedValue({ removed: true });
    pets.delete.mockResolvedValue({});
    const send = (method: 'GET' | 'POST' | 'DELETE', url: string) =>
      app.inject({ method, url, headers: STAFF }).then(r => r.json() as unknown);

    expect(await send('GET', '/api/v1/pets/breeds')).toEqual({ success: true, data: ['Labrador'] });
    expect(await send('GET', '/api/v1/pets/breeds/dog')).toEqual({
      success: true,
      data: ['Labrador'],
    });
    expect(await send('POST', '/api/v1/pets/pet-1/view')).toEqual({
      success: true,
      data: { recorded: true },
    });
    expect(await send('GET', '/api/v1/pets/pet-1/favorite/status')).toEqual({
      success: true,
      data: { isFavorite: true },
    });
    expect(await send('POST', '/api/v1/pets/pet-1/favorite')).toEqual({
      success: true,
      data: { favorited: true },
    });
    expect(await send('DELETE', '/api/v1/pets/pet-1/favorite')).toEqual({
      success: true,
      data: { removed: true },
    });
    expect(await send('DELETE', '/api/v1/pets/pet-1')).toEqual({ success: true });
  });

  it('POST /api/v1/pets/bulk-update sends the message and per-pet outcome', async () => {
    pets.update.mockRejectedValueOnce(Object.assign(new Error('nope'), { code: 7, details: 'no' }));

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/pets/bulk-update',
      headers: STAFF,
      payload: { petIds: ['pet-1', 'pet-2'], operation: 'archive' },
    });

    expect(res.json()).toEqual({
      success: true,
      message: 'Updated 1 of 2 pets',
      data: { successCount: 1, failedCount: 1, errors: [{ petId: 'pet-1', error: 'no' }] },
    });
  });
});

describe('pet waitlist routes send every response field', () => {
  let app: FastifyInstance;
  const applications = {
    getPetApplicationCapacity: vi.fn(),
    joinWaitlist: vi.fn(),
    getMyWaitlistPosition: vi.fn(),
    listWaitlist: vi.fn(),
  };
  const ENTRY: ApplicationsV1.WaitlistEntry = {
    entryId: 'wl-1',
    petId: 'pet-1',
    rescueId: 'rsc-1',
    userId: 'usr-1',
    status: ApplicationsV1.WaitlistEntryStatus.WAITLIST_ENTRY_STATUS_INVITED,
    createdAt: '2026-06-01T00:00:00.000Z',
    invitedAt: '2026-06-02T00:00:00.000Z',
    inviteExpiresAt: '2026-06-03T00:00:00.000Z',
  };
  const ENTRY_VIEW = {
    entry_id: 'wl-1',
    pet_id: 'pet-1',
    status: 'invited',
    created_at: '2026-06-01T00:00:00.000Z',
    invited_at: '2026-06-02T00:00:00.000Z',
    invite_expires_at: '2026-06-03T00:00:00.000Z',
  };

  beforeEach(() => {
    vi.resetAllMocks();
    app = Fastify({ logger: false });
    registerPetWaitlistRoutes(app, { client: stubClient<ApplicationsClient>(applications) });
  });

  afterEach(async () => {
    await app.close();
  });

  const get = (url: string) => app.inject({ method: 'GET', url, headers: STAFF });

  it('GET application-capacity sends applications_paused', async () => {
    applications.getPetApplicationCapacity.mockResolvedValue({ applicationsPaused: true });

    expect((await get('/api/v1/pets/pet-1/application-capacity')).json()).toEqual({
      applications_paused: true,
    });
  });

  it('POST waitlist sends the entry and position', async () => {
    applications.joinWaitlist.mockResolvedValue({ entry: ENTRY, position: 2 });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/pets/pet-1/waitlist',
      headers: STAFF,
    });

    expect(res.json()).toEqual({ entry: ENTRY_VIEW, position: 2 });
  });

  it('POST waitlist still serialises a missing entry as an empty object', async () => {
    applications.joinWaitlist.mockResolvedValue({ position: 0 });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/pets/pet-1/waitlist',
      headers: STAFF,
    });

    expect(res.json()).toEqual({ entry: {}, position: 0 });
  });

  it('GET waitlist/me sends the entry and position, or a null entry', async () => {
    applications.getMyWaitlistPosition.mockResolvedValueOnce({ entry: ENTRY, position: 3 });
    applications.getMyWaitlistPosition.mockResolvedValueOnce({ position: 0 });

    expect((await get('/api/v1/pets/pet-1/waitlist/me')).json()).toEqual({
      entry: ENTRY_VIEW,
      position: 3,
    });
    expect((await get('/api/v1/pets/pet-1/waitlist/me')).json()).toEqual({
      entry: null,
      position: 0,
    });
  });

  it('GET waitlist sends the staff entries and counts', async () => {
    applications.listWaitlist.mockResolvedValue({
      entries: [ENTRY],
      openApplicationCount: 4,
      maxOpenApplications: 5,
    });

    expect((await get('/api/v1/pets/pet-1/waitlist')).json()).toEqual({
      entries: [{ ...ENTRY_VIEW, user_id: 'usr-1' }],
      open_application_count: 4,
      max_open_applications: 5,
      waitlist_length: 1,
    });
  });
});
