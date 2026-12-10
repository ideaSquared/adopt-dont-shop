import { status as grpcStatus } from '@grpc/grpc-js';
import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { PetsV1, type Pet } from '@adopt-dont-shop/proto';

import type { PetsClient } from '../grpc-clients/pets-client.js';
import type { RescueClient } from '../grpc-clients/rescue-client.js';
import { stubClient } from '../../test/helpers/stub-client.js';

import { registerWidgetFeedRoutes } from './widget-feed.js';

const RESCUE_ID = '3f1f1a52-6d0c-4a3b-9a3e-0d8c8d0b6a11';
const URL_ = `/api/v1/public/rescues/${RESCUE_ID}/widget-pets`;
const THEME = { primary: '#1A2B3C', background: '#ffffff', text: '#000000' };

// The Pet message has many fields this route never reads; the fixture sets only the ones it uses,
// so the object literal is asserted to Pet.
const makePet = (overrides: Partial<Pet> = {}): Pet =>
  ({
    petId: 'pet-1',
    name: 'Biscuit',
    rescueId: RESCUE_ID,
    type: PetsV1.PetType.PET_TYPE_DOG,
    status: PetsV1.PetStatus.PET_STATUS_AVAILABLE,
    size: PetsV1.PetSize.PET_SIZE_MEDIUM,
    ageGroup: PetsV1.PetAgeGroup.PET_AGE_GROUP_YOUNG,
    ageYears: 2,
    ageMonths: 3,
    shortDescription: 'Friendly and playful',
    longDescription: 'A very long private-ish story',
    viewCount: 99,
    favoriteCount: 4,
    applicationCount: 7,
    maxOpenApplications: 3,
    extraJson: JSON.stringify({
      breed: 'Labrador',
      image_urls: ['/uploads/pets/biscuit.jpg', '/uploads/pets/second.jpg'],
      medical_notes: 'secret',
      location: { lat: 51.5, lng: -0.1 },
    }),
    ...overrides,
  }) as Pet;

describe('GET /api/v1/public/rescues/:rescueId/widget-pets', () => {
  let app: FastifyInstance;
  let getPublicEmbedConfig: Mock<RescueClient['getPublicEmbedConfig']>;
  let list: Mock<PetsClient['list']>;

  beforeEach(async () => {
    getPublicEmbedConfig = vi
      .fn<RescueClient['getPublicEmbedConfig']>()
      .mockResolvedValue({ embedTheme: THEME });
    list = vi.fn<PetsClient['list']>().mockResolvedValue({ pets: [makePet()] });
    app = Fastify({ logger: false });
    // The gateway's real credentialed allow-list, to prove this route overrides it alone.
    await app.register(cors, { origin: ['https://app.example.org'], credentials: true });
    await registerWidgetFeedRoutes(app, {
      client: stubClient<RescueClient>({ getPublicEmbedConfig }),
      petsClient: stubClient<PetsClient>({ list }),
      clientBaseUrl: 'https://adoptdontshop.example',
      assetBaseUrl: 'https://api.adoptdontshop.example',
    });
    app.get('/api/v1/other', { config: { public: true } }, async () => ({ ok: true }));
  });
  afterEach(async () => {
    await app.close();
  });

  const get = (headers: Record<string, string> = {}, url = URL_) =>
    app.inject({ method: 'GET', url, headers });

  it('returns the theme and a whitelisted view of the rescue available pets', async () => {
    const res = await get();

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      data: {
        theme: THEME,
        pets: [
          {
            id: 'pet-1',
            name: 'Biscuit',
            type: 'dog',
            breed: 'Labrador',
            age: { group: 'young', years: 2, months: 3 },
            size: 'medium',
            description: 'Friendly and playful',
            imageUrl: 'https://api.adoptdontshop.example/uploads/pets/biscuit.jpg',
            link: 'https://adoptdontshop.example/pets/pet-1',
          },
        ],
      },
    });
  });

  it('asks the pets service for available pets of that one rescue only, with a capped page', async () => {
    await get({}, `${URL_}?limit=5000&status=adopted&rescueId=other&search=x`);

    const req = list.mock.calls[0][0];
    expect(req.statusFilter).toBe(PetsV1.PetStatus.PET_STATUS_AVAILABLE);
    expect(req.rescueIdFilter).toBe(RESCUE_ID);
    expect(req.limit).toBeLessThanOrEqual(24);
    expect(req.search).toBeUndefined();
  });

  it('leaks no adopter data, distance, counts, internal notes or location', async () => {
    const res = await get({ 'x-client-location': '51.5,-0.1' });

    const body = res.body;
    for (const leaked of [
      'secret',
      'lat',
      'viewCount',
      'view_count',
      'distance',
      'medical',
      'rescue_id',
      'rescueId',
      '99',
    ]) {
      expect(body).not.toContain(leaked);
    }
  });

  it('never forwards caller identity to the services', async () => {
    await get({
      'x-user-id': 'usr-1',
      'x-user-permissions': 'pets.read:any',
      authorization: 'Bearer t',
    });

    for (const call of [getPublicEmbedConfig.mock.calls[0], list.mock.calls[0]]) {
      const md = call[1].getMap();
      expect(md['x-user-id']).toBeUndefined();
      expect(md['x-user-permissions']).toBeUndefined();
    }
  });

  it('answers a rescue that is not enabled and verified, unknown, or malformed with the same 404', async () => {
    getPublicEmbedConfig.mockRejectedValue(
      Object.assign(new Error('not found'), { code: grpcStatus.NOT_FOUND })
    );

    const [a, b] = await Promise.all([get(), get({}, '/api/v1/public/rescues/nope/widget-pets')]);

    expect(a.statusCode).toBe(404);
    expect(b.statusCode).toBe(404);
    expect(a.body).toBe(b.body);
    expect(list).not.toHaveBeenCalled();
  });

  it('does not cache a 404, and still lets the cross-origin page read it', async () => {
    getPublicEmbedConfig.mockRejectedValue(
      Object.assign(new Error('not found'), { code: grpcStatus.NOT_FOUND })
    );

    const res = await get({ origin: 'https://rescue-site.example' });

    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['access-control-allow-origin']).toBe('*');
  });

  describe('cross-origin', () => {
    it('allows any origin with no credentials, even one on the credentialed allow-list', async () => {
      for (const origin of ['https://rescue-site.example', 'https://app.example.org']) {
        const res = await get({ origin });

        expect(res.headers['access-control-allow-origin']).toBe('*');
        expect(res.headers['access-control-allow-credentials']).toBeUndefined();
        expect(String(res.headers.vary ?? '')).not.toMatch(/origin/i);
        expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
      }
    });

    it('leaves every other route on the credentialed allow-list', async () => {
      const allowed = await app.inject({
        method: 'GET',
        url: '/api/v1/other',
        headers: { origin: 'https://app.example.org' },
      });
      const stranger = await app.inject({
        method: 'GET',
        url: '/api/v1/other',
        headers: { origin: 'https://rescue-site.example' },
      });

      expect(allowed.headers['access-control-allow-origin']).toBe('https://app.example.org');
      expect(allowed.headers['access-control-allow-credentials']).toBe('true');
      expect(stranger.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('caching', () => {
    it('is cacheable for 60 seconds in the browser and 5 minutes in a shared cache', async () => {
      const res = await get();

      expect(res.headers['cache-control']).toBe('public, max-age=60, s-maxage=300');
      expect(res.headers.etag).toMatch(/^"[A-Za-z0-9_-]+"$/);
    });

    it('answers 304 with no body to a matching If-None-Match', async () => {
      const first = await get();

      const second = await get({ 'if-none-match': String(first.headers.etag) });

      expect(second.statusCode).toBe(304);
      expect(second.body).toBe('');
      expect(second.headers.etag).toBe(first.headers.etag);
      expect(second.headers['access-control-allow-origin']).toBe('*');
    });

    it('answers 304 to a weak or listed validator, and 200 to a stale one', async () => {
      const first = await get();
      const etag = String(first.headers.etag);

      expect((await get({ 'if-none-match': `W/${etag}` })).statusCode).toBe(304);
      expect((await get({ 'if-none-match': `"other", ${etag}` })).statusCode).toBe(304);
      expect((await get({ 'if-none-match': '"stale"' })).statusCode).toBe(200);
    });

    it('changes the ETag when a pet changes', async () => {
      const first = await get();
      list.mockResolvedValue({ pets: [makePet({ name: 'Biscuit II' })] });

      const second = await get({ 'if-none-match': String(first.headers.etag) });

      expect(second.statusCode).toBe(200);
      expect(second.headers.etag).not.toBe(first.headers.etag);
    });
  });

  it('sets no cookie', async () => {
    const res = await get();

    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('has its own per-IP rate limit', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 61; i++) {
      statuses.push((await get()).statusCode);
    }

    expect(statuses.slice(0, 60).every(code => code === 200)).toBe(true);
    expect(statuses[60]).toBe(429);
  });

  it('lets a cross-origin page read the 429 too, without credentials', async () => {
    let limited = await get({ origin: 'https://app.example.org' });
    for (let i = 0; i < 60 && limited.statusCode !== 429; i++) {
      limited = await get({ origin: 'https://app.example.org' });
    }

    expect(limited.statusCode).toBe(429);
    expect(limited.headers['access-control-allow-origin']).toBe('*');
    expect(limited.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('omits an image that is not a safe URL and keeps the pet', async () => {
    list.mockResolvedValue({
      pets: [makePet({ extraJson: JSON.stringify({ image_urls: ['javascript:alert(1)'] }) })],
    });

    const res = await get();

    expect(res.json().data.pets[0].imageUrl).toBeNull();
  });
});
