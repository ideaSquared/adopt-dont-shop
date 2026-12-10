import { status } from '@grpc/grpc-js';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RescueV1 } from '@adopt-dont-shop/proto';

import type { RescueClient } from '../grpc-clients/rescue-client.js';

import { registerFosterRequestRoutes } from './foster-request.js';

const RESCUE_ID = '11111111-1111-4111-8111-111111111111';
const REQUEST_ID = '22222222-2222-4222-8222-222222222222';
const PET_ID = '33333333-3333-4333-8333-333333333333';
const HEADERS = { 'x-user-id': 'usr-1', 'x-user-roles': 'rescue_staff' };

const REQUEST: RescueV1.FosterRequest = {
  requestId: REQUEST_ID,
  rescueId: RESCUE_ID,
  petId: PET_ID,
  message: 'Who can take her?',
  species: 'cat',
  size: 'small',
  neededBy: '2026-07-10',
  status: RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_OPEN,
  createdBy: 'usr-1',
  createdAt: '2026-07-01T10:00:00Z',
  recipientCount: 3,
  responses: [
    {
      requestId: REQUEST_ID,
      userId: 'usr-2',
      answer: RescueV1.FosterRequestAnswer.FOSTER_REQUEST_ANSWER_CAN_TAKE,
      note: 'Friday works',
      respondedAt: '2026-07-01T11:00:00Z',
    },
  ],
};

function makeClient() {
  const createFosterRequest = vi.fn();
  const respondToFosterRequest = vi.fn();
  const getFosterRequest = vi.fn();
  const listFosterRequests = vi.fn();
  const closeFosterRequest = vi.fn();
  const client = {
    createFosterRequest,
    respondToFosterRequest,
    getFosterRequest,
    listFosterRequests,
    closeFosterRequest,
  } as unknown as RescueClient;
  return {
    client,
    createFosterRequest,
    respondToFosterRequest,
    getFosterRequest,
    listFosterRequests,
    closeFosterRequest,
  };
}

describe('foster request routes', () => {
  let m: ReturnType<typeof makeClient>;
  let app: FastifyInstance;

  beforeEach(async () => {
    m = makeClient();
    app = Fastify({ logger: false });
    await registerFosterRequestRoutes(app, { client: m.client });
  });

  afterEach(async () => {
    await app.close();
  });

  describe('POST /api/v1/foster/requests', () => {
    const BODY = {
      rescueId: RESCUE_ID,
      petId: PET_ID,
      message: 'Who can take her?',
      neededBy: '2026-07-10',
    };
    const post = (payload: Record<string, unknown> = BODY) =>
      app.inject({ method: 'POST', url: '/api/v1/foster/requests', headers: HEADERS, payload });

    it('sends the broadcast and returns the request with how many it went to', async () => {
      m.createFosterRequest.mockResolvedValueOnce({ request: REQUEST });

      const res = await post();

      expect(res.statusCode).toBe(201);
      expect(JSON.parse(res.body).data).toMatchObject({
        requestId: REQUEST_ID,
        status: 'open',
        recipientCount: 3,
      });
      expect(m.createFosterRequest.mock.calls[0][0]).toEqual(BODY);
    });

    it('maps the daily limit to 409 and a missing permission to 403', async () => {
      m.createFosterRequest.mockRejectedValueOnce({
        code: status.FAILED_PRECONDITION,
        details: 'limit',
      });
      expect((await post()).statusCode).toBe(409);

      m.createFosterRequest.mockRejectedValueOnce({
        code: status.PERMISSION_DENIED,
        details: 'no',
      });
      expect((await post()).statusCode).toBe(403);
    });

    it('requires every field and drops unknown ones before they reach the service', async () => {
      expect((await post({ rescueId: RESCUE_ID })).statusCode).toBe(400);
      expect(m.createFosterRequest).not.toHaveBeenCalled();

      m.createFosterRequest.mockResolvedValueOnce({ request: REQUEST });
      await post({ ...BODY, createdBy: 'usr-9' });
      expect(m.createFosterRequest.mock.calls[0][0]).toEqual(BODY);
    });
  });

  describe('GET /api/v1/foster/requests', () => {
    it('lists the rescue requests with their replies, filtered by status', async () => {
      m.listFosterRequests.mockResolvedValueOnce({ requests: [REQUEST] });

      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/foster/requests?rescueId=${RESCUE_ID}&status=open`,
        headers: HEADERS,
      });

      expect(res.statusCode).toBe(200);
      const [first] = JSON.parse(res.body).data;
      expect(first.responses[0]).toMatchObject({ userId: 'usr-2', answer: 'can_take' });
      expect(m.listFosterRequests.mock.calls[0][0]).toEqual({
        rescueId: RESCUE_ID,
        statusFilter: RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_OPEN,
      });
    });

    it('requires a rescue id', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/foster/requests',
        headers: HEADERS,
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('GET /api/v1/foster/requests/:requestId', () => {
    it('returns one request, and 403 for someone it was not sent to', async () => {
      m.getFosterRequest.mockResolvedValueOnce({ request: REQUEST });
      const ok = await app.inject({
        method: 'GET',
        url: `/api/v1/foster/requests/${REQUEST_ID}`,
        headers: HEADERS,
      });
      expect(ok.statusCode).toBe(200);
      expect(m.getFosterRequest.mock.calls[0][0]).toEqual({ requestId: REQUEST_ID });

      m.getFosterRequest.mockRejectedValueOnce({ code: status.PERMISSION_DENIED, details: 'no' });
      const denied = await app.inject({
        method: 'GET',
        url: `/api/v1/foster/requests/${REQUEST_ID}`,
        headers: HEADERS,
      });
      expect(denied.statusCode).toBe(403);
    });
  });

  describe('POST /api/v1/foster/requests/:requestId/respond', () => {
    const respond = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: `/api/v1/foster/requests/${REQUEST_ID}/respond`,
        headers: HEADERS,
        payload,
      });

    it('sends the answer and returns the saved reply', async () => {
      m.respondToFosterRequest.mockResolvedValueOnce({ response: REQUEST.responses[0] });

      const res = await respond({ answer: 'can_take', note: 'Friday works' });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data).toMatchObject({ answer: 'can_take', userId: 'usr-2' });
      expect(m.respondToFosterRequest.mock.calls[0][0]).toEqual({
        requestId: REQUEST_ID,
        answer: RescueV1.FosterRequestAnswer.FOSTER_REQUEST_ANSWER_CAN_TAKE,
        note: 'Friday works',
      });
    });

    it('maps a closed request to 409, and rejects an unknown answer', async () => {
      m.respondToFosterRequest.mockRejectedValueOnce({
        code: status.FAILED_PRECONDITION,
        details: 'closed',
      });
      expect((await respond({ answer: 'cannot' })).statusCode).toBe(409);
      expect((await respond({ answer: 'maybe' })).statusCode).toBe(400);
    });
  });

  describe('POST /api/v1/foster/requests/:requestId/close', () => {
    const close = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: `/api/v1/foster/requests/${REQUEST_ID}/close`,
        headers: HEADERS,
        payload,
      });

    it('closes the request as filled', async () => {
      m.closeFosterRequest.mockResolvedValueOnce({
        request: { ...REQUEST, status: RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_FILLED },
      });

      const res = await close({ status: 'filled' });

      expect(JSON.parse(res.body).data.status).toBe('filled');
      expect(m.closeFosterRequest.mock.calls[0][0]).toEqual({
        requestId: REQUEST_ID,
        status: RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_FILLED,
      });
    });

    it('does not accept open as a closing status', async () => {
      expect((await close({ status: 'open' })).statusCode).toBe(400);
      expect(m.closeFosterRequest).not.toHaveBeenCalled();
    });
  });
});
