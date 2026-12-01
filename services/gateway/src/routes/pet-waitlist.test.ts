import { status as grpcStatus } from '@grpc/grpc-js';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApplicationsV1 } from '@adopt-dont-shop/proto';

import type { ApplicationsClient } from '../grpc-clients/applications-client.js';
import { stubClient } from '../../test/helpers/stub-client.js';

import { registerPetWaitlistRoutes } from './pet-waitlist.js';

const ADOPTER = { 'x-user-id': 'usr-1', 'x-user-roles': 'adopter' };
const STAFF = {
  'x-user-id': 'staff-1',
  'x-user-roles': 'rescue_staff',
  'x-user-permissions': 'applications.read',
  'x-rescue-id': 'rsc-1',
};

const ENTRY: ApplicationsV1.WaitlistEntry = {
  entryId: 'wl-1',
  petId: 'pet-1',
  rescueId: 'rsc-1',
  userId: 'usr-1',
  status: ApplicationsV1.WaitlistEntryStatus.WAITLIST_ENTRY_STATUS_WAITING,
  createdAt: '2026-06-01T00:00:00.000Z',
};

const grpcError = (code: number, details: string) =>
  Object.assign(new Error(details), { code, details });

describe('pet waitlist routes', () => {
  let app: FastifyInstance;
  const joinWaitlist = vi.fn();
  const leaveWaitlist = vi.fn();
  const getMyWaitlistPosition = vi.fn();
  const listWaitlist = vi.fn();
  const getPetApplicationCapacity = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
    app = Fastify({ logger: false });
    // Stand-in for the gateway authenticate hook: a route that did not opt in with
    // `config.public` needs an identity.
    app.addHook('onRequest', async (req, reply) => {
      const isPublic = req.routeOptions.config?.public === true;
      if (!isPublic && !req.headers['x-user-id']) {
        return reply.code(401).send({ error: 'unauthenticated' });
      }
      return undefined;
    });
    registerPetWaitlistRoutes(app, {
      client: stubClient<ApplicationsClient>({
        joinWaitlist,
        leaveWaitlist,
        getMyWaitlistPosition,
        listWaitlist,
        getPetApplicationCapacity,
      }),
    });
  });

  afterEach(async () => {
    await app.close();
  });

  describe('GET /api/v1/pets/:id/application-capacity', () => {
    it('is public and returns only the paused flag', async () => {
      getPetApplicationCapacity.mockResolvedValue({ applicationsPaused: true });
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/pets/pet-1/application-capacity',
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ applications_paused: true });
      expect(getPetApplicationCapacity.mock.calls[0][0]).toEqual({ petId: 'pet-1' });
    });
  });

  describe('POST /api/v1/pets/:id/waitlist', () => {
    it('returns 201 with the entry and position, without user_id', async () => {
      joinWaitlist.mockResolvedValue({ entry: ENTRY, position: 3 });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/pets/pet-1/waitlist',
        headers: ADOPTER,
      });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toEqual({
        entry: {
          entry_id: 'wl-1',
          pet_id: 'pet-1',
          status: 'waiting',
          created_at: '2026-06-01T00:00:00.000Z',
          invited_at: null,
          invite_expires_at: null,
        },
        position: 3,
      });
      expect(joinWaitlist.mock.calls[0][0]).toEqual({ petId: 'pet-1' });
    });

    it('requires authentication', async () => {
      const res = await app.inject({ method: 'POST', url: '/api/v1/pets/pet-1/waitlist' });
      expect(res.statusCode).toBe(401);
      expect(joinWaitlist).not.toHaveBeenCalled();
    });

    it('maps a refused join (FAILED_PRECONDITION) to 409', async () => {
      joinWaitlist.mockRejectedValue(grpcError(grpcStatus.FAILED_PRECONDITION, 'not at cap'));
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/pets/pet-1/waitlist',
        headers: ADOPTER,
      });
      expect(res.statusCode).toBe(409);
    });
  });

  describe('DELETE /api/v1/pets/:id/waitlist', () => {
    it('returns 204 and forwards the pet id', async () => {
      leaveWaitlist.mockResolvedValue({});
      const res = await app.inject({
        method: 'DELETE',
        url: '/api/v1/pets/pet-1/waitlist',
        headers: ADOPTER,
      });
      expect(res.statusCode).toBe(204);
      expect(leaveWaitlist.mock.calls[0][0]).toEqual({ petId: 'pet-1' });
    });

    it('requires authentication', async () => {
      const res = await app.inject({ method: 'DELETE', url: '/api/v1/pets/pet-1/waitlist' });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('GET /api/v1/pets/:id/waitlist/me', () => {
    it('returns the invited entry with lowercase status and invite timestamps', async () => {
      getMyWaitlistPosition.mockResolvedValue({
        entry: {
          ...ENTRY,
          status: ApplicationsV1.WaitlistEntryStatus.WAITLIST_ENTRY_STATUS_INVITED,
          invitedAt: '2026-06-02T00:00:00.000Z',
          inviteExpiresAt: '2026-06-04T00:00:00.000Z',
        },
        position: 1,
      });
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/pets/pet-1/waitlist/me',
        headers: ADOPTER,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.entry).toMatchObject({
        status: 'invited',
        invited_at: '2026-06-02T00:00:00.000Z',
        invite_expires_at: '2026-06-04T00:00:00.000Z',
      });
      expect(body.entry).not.toHaveProperty('user_id');
      expect(body.position).toBe(1);
    });

    it('returns a null entry and position 0 when the caller is not queued', async () => {
      getMyWaitlistPosition.mockResolvedValue({ position: 0 });
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/pets/pet-1/waitlist/me',
        headers: ADOPTER,
      });
      expect(res.json()).toEqual({ entry: null, position: 0 });
    });

    it('requires authentication', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/v1/pets/pet-1/waitlist/me' });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('GET /api/v1/pets/:id/waitlist (staff)', () => {
    it('returns entries with user_id, the cap, the open count and the length', async () => {
      listWaitlist.mockResolvedValue({
        entries: [ENTRY, { ...ENTRY, entryId: 'wl-2', userId: 'usr-2' }],
        openApplicationCount: 2,
        maxOpenApplications: 2,
      });
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/pets/pet-1/waitlist',
        headers: STAFF,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.entries.map((e: { user_id: string }) => e.user_id)).toEqual(['usr-1', 'usr-2']);
      expect(body).toMatchObject({
        open_application_count: 2,
        max_open_applications: 2,
        waitlist_length: 2,
      });
    });

    it('returns a null cap when the pet has none', async () => {
      listWaitlist.mockResolvedValue({ entries: [], openApplicationCount: 0 });
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/pets/pet-1/waitlist',
        headers: STAFF,
      });
      expect(res.json()).toMatchObject({ max_open_applications: null, waitlist_length: 0 });
    });

    it('maps a service refusal to 403', async () => {
      listWaitlist.mockRejectedValue(grpcError(grpcStatus.PERMISSION_DENIED, 'denied'));
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/pets/pet-1/waitlist',
        headers: ADOPTER,
      });
      expect(res.statusCode).toBe(403);
    });
  });
});
