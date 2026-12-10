import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { status as grpcStatus } from '@grpc/grpc-js';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ApplicationsClient } from '../grpc-clients/applications-client.js';
import { registerCsrfProtection } from '../middleware/csrf.js';
import { stubClient } from '../../test/helpers/stub-client.js';
import { quietLogger } from '../../test/helpers/test-logger.js';

import { createEmailRateLimiter } from './email-rate-limiter.js';
import { registerReferenceResponsesRoutes } from './reference-responses.js';

const TOKEN = 'k3Yh9aQp0Zr2Vb7NcX1dLm4sTu8WeFgJiO5AaBcDeFg';
const URL = `/api/v1/reference-responses/${TOKEN}`;

const ANSWER = {
  knownForMonths: 30,
  relationship: 'Former neighbour',
  suitabilityRating: 4,
  concerns: 'Needs a secure garden',
  consentToContact: true,
};

const grpcError = (code: number, details: string) =>
  Object.assign(new Error(details), { code, details });

describe('reference response routes', () => {
  let app: FastifyInstance;
  const getReferenceRequest = vi.fn();
  const submitReferenceResponse = vi.fn();

  const build = async (opts: { tokenMax?: number } = {}) => {
    const instance = Fastify({ logger: false });
    await instance.register(cookie);
    await instance.register(rateLimit, { global: false, max: 1000, timeWindow: '1 minute' });
    // The real CSRF hook, so the exemption is exercised rather than assumed.
    registerCsrfProtection(instance, { logger: quietLogger });
    // Stand-in for the gateway authenticate hook: a route that did not opt in with
    // `config.public` needs an identity.
    instance.addHook('onRequest', async (req, reply) => {
      if (req.routeOptions.config?.public !== true) {
        return reply.code(401).send({ error: 'unauthenticated' });
      }
      return undefined;
    });
    registerReferenceResponsesRoutes(instance, {
      client: stubClient<ApplicationsClient>({ getReferenceRequest, submitReferenceResponse }),
      tokenRateLimiter: createEmailRateLimiter({ max: opts.tokenMax ?? 100, windowMs: 60_000 }),
    });
    return instance;
  };

  beforeEach(async () => {
    vi.resetAllMocks();
    app = await build();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('GET /api/v1/reference-responses/:token', () => {
    it('is public and returns only the expiry', async () => {
      getReferenceRequest.mockResolvedValue({ expiresAt: '2026-07-15T10:00:00.000Z' });

      const res = await app.inject({ method: 'GET', url: URL });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        success: true,
        data: { expiresAt: '2026-07-15T10:00:00.000Z' },
      });
      expect(getReferenceRequest.mock.calls[0][0]).toEqual({ token: TOKEN });
    });

    it.each([
      [grpcStatus.NOT_FOUND, 'reference_request_invalid', 404],
      [grpcStatus.FAILED_PRECONDITION, 'reference_request_expired', 410],
      [grpcStatus.ALREADY_EXISTS, 'reference_request_already_used', 410],
    ])('reports gRPC %s %s as HTTP %s with a stable error code', async (code, details, http) => {
      getReferenceRequest.mockRejectedValue(grpcError(code, details));

      const res = await app.inject({ method: 'GET', url: URL });

      expect(res.statusCode).toBe(http);
      expect(res.json()).toEqual({ error: details });
    });

    it('does not treat an Object.prototype key in the error details as a reference error', async () => {
      getReferenceRequest.mockRejectedValue(grpcError(grpcStatus.INTERNAL, 'toString'));

      const res = await app.inject({ method: 'GET', url: URL });

      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'internal_error' });
    });

    it('hides internal faults behind a generic 5xx', async () => {
      getReferenceRequest.mockRejectedValue(grpcError(grpcStatus.INTERNAL, 'pg: relation missing'));

      const res = await app.inject({ method: 'GET', url: URL });

      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'internal_error' });
    });

    it('sets no cookie and ignores a session cookie', async () => {
      getReferenceRequest.mockResolvedValue({ expiresAt: '2026-07-15T10:00:00.000Z' });

      const res = await app.inject({
        method: 'GET',
        url: URL,
        headers: { cookie: 'accessToken=staff.session.jwt' },
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['set-cookie']).toBeUndefined();
    });
  });

  describe('POST /api/v1/reference-responses/:token', () => {
    it('records the answers and returns 201 with the response time', async () => {
      submitReferenceResponse.mockResolvedValue({ respondedAt: '2026-07-01T10:00:00.000Z' });

      const res = await app.inject({ method: 'POST', url: URL, payload: ANSWER });

      expect(res.statusCode).toBe(201);
      expect(res.json()).toEqual({
        success: true,
        data: { respondedAt: '2026-07-01T10:00:00.000Z' },
      });
      expect(submitReferenceResponse.mock.calls[0][0]).toEqual({ token: TOKEN, ...ANSWER });
      expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('answers a replay with 410 reference_request_already_used', async () => {
      submitReferenceResponse.mockRejectedValue(
        grpcError(grpcStatus.ALREADY_EXISTS, 'reference_request_already_used')
      );

      const res = await app.inject({ method: 'POST', url: URL, payload: ANSWER });

      expect(res.statusCode).toBe(410);
      expect(res.json()).toEqual({ error: 'reference_request_already_used' });
    });

    it.each([
      ['a missing rating', { ...ANSWER, suitabilityRating: undefined }],
      ['a rating out of range', { ...ANSWER, suitabilityRating: 6 }],
      ['a blank relationship', { ...ANSWER, relationship: '' }],
      ['over-long concerns', { ...ANSWER, concerns: 'x'.repeat(2001) }],
      ['a missing consent answer', { ...ANSWER, consentToContact: undefined }],
    ])('rejects %s with 400 before calling the service', async (_name, payload) => {
      const res = await app.inject({ method: 'POST', url: URL, payload });

      expect(res.statusCode).toBe(400);
      expect(submitReferenceResponse).not.toHaveBeenCalled();
    });

    it('rejects unknown body fields with 400 instead of silently dropping them', async () => {
      const res = await app.inject({
        method: 'POST',
        url: URL,
        payload: { ...ANSWER, email: 'pat@example.com' },
      });

      expect(res.statusCode).toBe(400);
      expect(submitReferenceResponse).not.toHaveBeenCalled();
    });

    it('rejects an oversized body with 413', async () => {
      const res = await app.inject({
        method: 'POST',
        url: URL,
        payload: { ...ANSWER, concerns: 'x'.repeat(40_000) },
      });

      expect(res.statusCode).toBe(413);
      expect(submitReferenceResponse).not.toHaveBeenCalled();
    });

    describe('CSRF', () => {
      beforeEach(() => {
        submitReferenceResponse.mockResolvedValue({ respondedAt: '2026-07-01T10:00:00.000Z' });
      });

      it('is exempt: a request carrying session and CSRF cookies but no CSRF header still succeeds', async () => {
        const res = await app.inject({
          method: 'POST',
          url: URL,
          headers: { cookie: 'accessToken=staff.session.jwt; csrfToken=stale' },
          payload: ANSWER,
        });

        expect(res.statusCode).toBe(201);
      });

      it('is exempt without any cookie too', async () => {
        const res = await app.inject({ method: 'POST', url: URL, payload: ANSWER });

        expect(res.statusCode).toBe(201);
      });
    });
  });

  describe('rate limits', () => {
    it('caps requests per IP: the 11th answer attempt from one IP in a minute is 429', async () => {
      submitReferenceResponse.mockRejectedValue(
        grpcError(grpcStatus.NOT_FOUND, 'reference_request_invalid')
      );

      const statuses: number[] = [];
      for (let i = 0; i < 11; i += 1) {
        // A different token each time, so only the per-IP cap can be what trips.
        const res = await app.inject({
          method: 'POST',
          url: `/api/v1/reference-responses/token-${i}`,
          payload: ANSWER,
        });
        statuses.push(res.statusCode);
      }

      expect(statuses.slice(0, 10).every(s => s === 404)).toBe(true);
      expect(statuses[10]).toBe(429);
    });

    it('caps requests per token across IPs', async () => {
      await app.close();
      app = await build({ tokenMax: 2 });
      getReferenceRequest.mockResolvedValue({ expiresAt: '2026-07-15T10:00:00.000Z' });

      const statuses: number[] = [];
      for (const ip of ['1.1.1.1', '2.2.2.2', '3.3.3.3']) {
        const res = await app.inject({
          method: 'GET',
          url: URL,
          remoteAddress: ip,
        });
        statuses.push(res.statusCode);
      }

      expect(statuses).toEqual([200, 200, 429]);
      expect(getReferenceRequest).toHaveBeenCalledTimes(2);
    });
  });
});
