import { status } from '@grpc/grpc-js';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RescueV1 } from '@adopt-dont-shop/proto';

import type { RescueClient } from '../grpc-clients/rescue-client.js';

import { registerFosterProfileRoutes } from './foster-profile.js';

const RESCUE_ID = '11111111-1111-4111-8111-111111111111';
const HEADERS = { 'x-user-id': 'usr-1', 'x-user-roles': 'adopter' };

const PROFILE: RescueV1.FosterProfile = {
  rescueId: RESCUE_ID,
  userId: 'usr-1',
  status: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_AVAILABLE,
  capacity: 2,
  species: ['cat'],
  sizes: ['small'],
  availableFrom: '2026-07-01',
  contactable: true,
  createdAt: '2026-06-01T10:00:00Z',
  updatedAt: '2026-06-01T10:00:00Z',
};

const BODY = {
  rescueId: RESCUE_ID,
  status: 'available',
  capacity: 2,
  species: ['cat'],
  sizes: ['small'],
  availableFrom: '2026-07-01',
  contactable: true,
};

function makeClient() {
  const getMyFosterProfile = vi.fn();
  const updateMyFosterProfile = vi.fn();
  const listFosterProfiles = vi.fn();
  const client = {
    getMyFosterProfile,
    updateMyFosterProfile,
    listFosterProfiles,
  } as unknown as RescueClient;
  return { client, getMyFosterProfile, updateMyFosterProfile, listFosterProfiles };
}

describe('foster profile routes', () => {
  let m: ReturnType<typeof makeClient>;
  let app: FastifyInstance;

  beforeEach(async () => {
    m = makeClient();
    app = Fastify({ logger: false });
    await registerFosterProfileRoutes(app, { client: m.client });
  });

  afterEach(async () => {
    await app.close();
  });

  describe('GET /api/v1/foster/profile', () => {
    const get = (query = `?rescueId=${RESCUE_ID}`) =>
      app.inject({ method: 'GET', url: `/api/v1/foster/profile${query}`, headers: HEADERS });

    it('returns the foster own profile with readable tokens', async () => {
      m.getMyFosterProfile.mockResolvedValueOnce({ profile: PROFILE });

      const res = await get();

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data).toMatchObject({
        rescueId: RESCUE_ID,
        status: 'available',
        capacity: 2,
        species: ['cat'],
        availableFrom: '2026-07-01',
        contactable: true,
      });
      expect(m.getMyFosterProfile.mock.calls[0][0]).toEqual({ rescueId: RESCUE_ID });
    });

    it('maps a user with no profile (not an approved foster) to 404', async () => {
      m.getMyFosterProfile.mockRejectedValueOnce({ code: status.NOT_FOUND, details: 'none' });

      expect((await get()).statusCode).toBe(404);
    });

    it('requires a rescue id', async () => {
      expect((await get('')).statusCode).toBe(400);
      expect(m.getMyFosterProfile).not.toHaveBeenCalled();
    });
  });

  describe('PUT /api/v1/foster/profile', () => {
    const put = (payload: Record<string, unknown>) =>
      app.inject({ method: 'PUT', url: '/api/v1/foster/profile', headers: HEADERS, payload });

    it('sends the availability to the service and returns the saved profile', async () => {
      m.updateMyFosterProfile.mockResolvedValueOnce({ profile: PROFILE });

      const res = await put(BODY);

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data.status).toBe('available');
      expect(m.updateMyFosterProfile.mock.calls[0][0]).toEqual({
        rescueId: RESCUE_ID,
        status: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_AVAILABLE,
        capacity: 2,
        species: ['cat'],
        sizes: ['small'],
        availableFrom: '2026-07-01',
        availableUntil: undefined,
        notes: undefined,
        contactable: true,
      });
    });

    it('pauses availability', async () => {
      m.updateMyFosterProfile.mockResolvedValueOnce({
        profile: { ...PROFILE, status: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_PAUSED },
      });

      const res = await put({ ...BODY, status: 'paused' });

      expect(JSON.parse(res.body).data.status).toBe('paused');
      expect(m.updateMyFosterProfile.mock.calls[0][0].status).toBe(
        RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_PAUSED
      );
    });

    it('maps a user with no profile to 404', async () => {
      m.updateMyFosterProfile.mockRejectedValueOnce({ code: status.NOT_FOUND, details: 'none' });

      expect((await put(BODY)).statusCode).toBe(404);
    });

    it('maps a value the service rejects to 400', async () => {
      m.updateMyFosterProfile.mockRejectedValueOnce({
        code: status.INVALID_ARGUMENT,
        details: 'capacity',
      });

      expect((await put({ ...BODY, capacity: 500 })).statusCode).toBe(400);
    });

    it('rejects an unknown status or a missing field before calling the service', async () => {
      expect((await put({ ...BODY, status: 'maybe' })).statusCode).toBe(400);
      const { contactable: _omitted, ...rest } = BODY;
      void _omitted;
      expect((await put(rest)).statusCode).toBe(400);
      expect(m.updateMyFosterProfile).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/v1/foster/profiles', () => {
    it('lists profiles, passing every filter through', async () => {
      m.listFosterProfiles.mockResolvedValueOnce({ profiles: [PROFILE] });

      const res = await app.inject({
        method: 'GET',
        url:
          `/api/v1/foster/profiles?rescueId=${RESCUE_ID}&status=available&species=cat&size=small` +
          '&windowStart=2026-07-10&windowEnd=2026-07-20&withCapacity=true',
        headers: HEADERS,
      });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data).toHaveLength(1);
      expect(m.listFosterProfiles.mock.calls[0][0]).toEqual({
        rescueId: RESCUE_ID,
        statusFilter: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_AVAILABLE,
        speciesFilter: 'cat',
        sizeFilter: 'small',
        windowStart: '2026-07-10',
        windowEnd: '2026-07-20',
        withCapacity: true,
      });
    });

    it('sends no filters when none are given', async () => {
      m.listFosterProfiles.mockResolvedValueOnce({ profiles: [] });

      await app.inject({
        method: 'GET',
        url: `/api/v1/foster/profiles?rescueId=${RESCUE_ID}`,
        headers: HEADERS,
      });

      expect(m.listFosterProfiles.mock.calls[0][0]).toEqual({
        rescueId: RESCUE_ID,
        statusFilter: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_UNSPECIFIED,
        speciesFilter: '',
        sizeFilter: '',
        windowStart: undefined,
        windowEnd: undefined,
        withCapacity: false,
      });
    });

    it('maps staff of another rescue (PERMISSION_DENIED) to 403', async () => {
      m.listFosterProfiles.mockRejectedValueOnce({ code: status.PERMISSION_DENIED, details: 'no' });

      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/foster/profiles?rescueId=${RESCUE_ID}`,
        headers: HEADERS,
      });

      expect(res.statusCode).toBe(403);
    });

    it('rejects an unknown status filter and a missing rescue id', async () => {
      const bad = await app.inject({
        method: 'GET',
        url: `/api/v1/foster/profiles?rescueId=${RESCUE_ID}&status=maybe`,
        headers: HEADERS,
      });
      const missing = await app.inject({
        method: 'GET',
        url: '/api/v1/foster/profiles',
        headers: HEADERS,
      });

      expect(bad.statusCode).toBe(400);
      expect(missing.statusCode).toBe(400);
      expect(m.listFosterProfiles).not.toHaveBeenCalled();
    });
  });
});
