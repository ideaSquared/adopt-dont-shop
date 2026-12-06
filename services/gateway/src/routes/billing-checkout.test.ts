import rateLimit from '@fastify/rate-limit';
import { status as grpcStatus } from '@grpc/grpc-js';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RescueClient } from '../grpc-clients/rescue-client.js';
import { stubClient } from '../../test/helpers/stub-client.js';
import { registerBillingCheckoutRoutes } from './billing-checkout.js';

const ALLOWED_ORIGINS = ['https://rescue.example.test', 'http://localhost:3002'];
const URL_PATH = '/api/v1/rescues/rsc-1/billing/checkout-session';
const HEADERS = {
  'x-user-id': 'usr-admin',
  'x-user-roles': 'rescue_staff',
  'x-user-permissions': 'rescue.billing.manage',
  'x-rescue-id': 'rsc-1',
};

const body = (overrides: Record<string, unknown> = {}) => ({
  plan: 'growth',
  successUrl: 'https://rescue.example.test/plan?checkout=done',
  cancelUrl: 'https://rescue.example.test/plan',
  ...overrides,
});

describe('POST /api/v1/rescues/:rescueId/billing/checkout-session', () => {
  let app: FastifyInstance;
  const createCheckoutSession = vi.fn();

  const post = (payload: unknown) =>
    app.inject({ method: 'POST', url: URL_PATH, headers: HEADERS, payload: payload as object });

  beforeEach(async () => {
    createCheckoutSession.mockReset();
    createCheckoutSession.mockResolvedValue({
      sessionId: 'cs_stub_1',
      url: 'https://rescue.example.test/plan?checkout=done&checkout_session=cs_stub_1',
    });
    const client = stubClient<RescueClient>({ createCheckoutSession });
    app = Fastify({ logger: false });
    // global: false, as in production: only routes carrying their own config.rateLimit are limited.
    await app.register(rateLimit, { global: false, max: 1000, timeWindow: '1 minute' });
    await registerBillingCheckoutRoutes(app, { client, allowedOrigins: ALLOWED_ORIGINS });
  });

  afterEach(async () => {
    await app.close();
  });

  it('starts a checkout and returns the session', async () => {
    const res = await post(body());

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      data: {
        sessionId: 'cs_stub_1',
        url: 'https://rescue.example.test/plan?checkout=done&checkout_session=cs_stub_1',
      },
    });
  });

  it('passes the rescue, plan, promotion code and return URLs to the service with the caller', async () => {
    await post(body({ promotionCode: 'CHARITY-2026' }));

    expect(createCheckoutSession).toHaveBeenCalledTimes(1);
    const [request, metadata] = createCheckoutSession.mock.calls[0] as [
      Record<string, unknown>,
      { get: (key: string) => unknown[] },
    ];
    expect(request).toEqual({
      rescueId: 'rsc-1',
      plan: 'growth',
      promotionCode: 'CHARITY-2026',
      successUrl: 'https://rescue.example.test/plan?checkout=done',
      cancelUrl: 'https://rescue.example.test/plan',
    });
    expect(metadata.get('x-user-id')).toEqual(['usr-admin']);
    expect(metadata.get('x-user-permissions')).toEqual(['rescue.billing.manage']);
  });

  it('works without a promotion code', async () => {
    await post(body());

    expect(createCheckoutSession.mock.calls[0]?.[0]).toMatchObject({ promotionCode: undefined });
  });

  describe('return URLs', () => {
    it('accepts a URL on a second allowed origin, such as the local dev app', async () => {
      const res = await post(
        body({
          successUrl: 'http://localhost:3002/plan?checkout=done',
          cancelUrl: 'http://localhost:3002/plan',
        })
      );

      expect(res.statusCode).toBe(200);
    });

    it.each([
      ['another site', 'https://evil.example.test/plan'],
      ['a look-alike host', 'https://rescue.example.test.evil.test/plan'],
      ['an allowed host with credentials', 'https://user:secret@rescue.example.test/plan'],
      ['the wrong scheme for an allowed host', 'http://rescue.example.test/plan'],
      ['a different port', 'https://rescue.example.test:8443/plan'],
      ['a javascript: URL', 'javascript:alert(1)'],
      ['a relative path', '/plan'],
      ['not a URL', 'not a url'],
    ])('rejects a success URL on %s', async (_name, successUrl) => {
      const res = await post(body({ successUrl }));

      expect(res.statusCode).toBe(400);
      expect(createCheckoutSession).not.toHaveBeenCalled();
    });

    it('rejects a cancel URL off the allowed origins just the same', async () => {
      const res = await post(body({ cancelUrl: 'https://evil.example.test/plan' }));

      expect(res.statusCode).toBe(400);
      expect(createCheckoutSession).not.toHaveBeenCalled();
    });
  });

  describe('the request body', () => {
    it.each([
      ['no plan', { plan: undefined }],
      ['an empty plan', { plan: '' }],
      ['no success URL', { successUrl: undefined }],
      ['no cancel URL', { cancelUrl: undefined }],
      ['a plan that is not text', { plan: {} }],
    ])('rejects %s', async (_name, overrides) => {
      const res = await post(body(overrides));

      expect(res.statusCode).toBe(400);
      expect(createCheckoutSession).not.toHaveBeenCalled();
    });
  });

  describe('what the service says', () => {
    it.each([
      [grpcStatus.PERMISSION_DENIED, 403],
      [grpcStatus.NOT_FOUND, 404],
      [grpcStatus.INVALID_ARGUMENT, 400],
      [grpcStatus.FAILED_PRECONDITION, 409],
    ])('maps gRPC status %i to HTTP %i', async (code, httpStatus) => {
      createCheckoutSession.mockRejectedValue(Object.assign(new Error('refused'), { code }));

      const res = await post(body());

      expect(res.statusCode).toBe(httpStatus);
      expect(res.json()).toHaveProperty('error');
    });
  });

  describe('rate limiting', () => {
    it('allows 10 checkouts a minute from one address and then throttles', async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 11; i += 1) {
        statuses.push((await post(body())).statusCode);
      }

      expect(statuses.slice(0, 10).every(code => code === 200)).toBe(true);
      expect(statuses[10]).toBe(429);
      expect(createCheckoutSession).toHaveBeenCalledTimes(10);
    });
  });
});
