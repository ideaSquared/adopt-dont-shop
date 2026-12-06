import rateLimit from '@fastify/rate-limit';
import { status as grpcStatus } from '@grpc/grpc-js';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RescueClient } from '../grpc-clients/rescue-client.js';
import { stubClient } from '../../test/helpers/stub-client.js';
import { registerBillingStatusRoutes } from './billing-status.js';

const HEADERS = {
  'x-user-id': 'usr-admin',
  'x-user-roles': 'rescue_staff',
  'x-user-permissions': 'rescue.billing.read',
  'x-rescue-id': 'rsc-1',
};

describe('GET /api/v1/rescues/:rescueId/billing', () => {
  let app: FastifyInstance;
  const getBillingStatus = vi.fn();

  const get = () =>
    app.inject({ method: 'GET', url: '/api/v1/rescues/rsc-1/billing', headers: HEADERS });

  beforeEach(async () => {
    getBillingStatus.mockReset();
    getBillingStatus.mockResolvedValue({
      status: 'past_due',
      currentPeriodEnd: '2026-08-01T00:00:00.000Z',
      cancelAtPeriodEnd: false,
      planEndsAt: '2026-07-17T09:00:00.000Z',
    });
    const client = stubClient<RescueClient>({ getBillingStatus });
    app = Fastify({ logger: false });
    // global: false, as in production: only routes carrying their own config.rateLimit are limited.
    await app.register(rateLimit, { global: false, max: 1000, timeWindow: '1 minute' });
    await registerBillingStatusRoutes(app, { client });
  });

  afterEach(async () => {
    await app.close();
  });

  it("returns the rescue's billing status", async () => {
    const res = await get();

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      data: {
        status: 'past_due',
        currentPeriodEnd: '2026-08-01T00:00:00.000Z',
        cancelAtPeriodEnd: false,
        pendingPlan: null,
        planEndsAt: '2026-07-17T09:00:00.000Z',
      },
    });
  });

  it('asks the service about the rescue in the path, as the caller', async () => {
    await get();

    const [request, metadata] = getBillingStatus.mock.calls[0] as [
      Record<string, unknown>,
      { get: (key: string) => unknown[] },
    ];
    expect(request).toEqual({ rescueId: 'rsc-1' });
    expect(metadata.get('x-user-id')).toEqual(['usr-admin']);
    expect(metadata.get('x-user-permissions')).toEqual(['rescue.billing.read']);
  });

  it('gives nulls for what a subscription does not have', async () => {
    getBillingStatus.mockResolvedValue({ status: 'none', cancelAtPeriodEnd: false });

    const res = await get();

    expect(res.json().data).toEqual({
      status: 'none',
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      pendingPlan: null,
      planEndsAt: null,
    });
  });

  it.each([
    [grpcStatus.PERMISSION_DENIED, 403],
    [grpcStatus.NOT_FOUND, 404],
    [grpcStatus.INVALID_ARGUMENT, 400],
    [grpcStatus.FAILED_PRECONDITION, 409],
  ])('maps gRPC status %i to HTTP %i', async (code, httpStatus) => {
    getBillingStatus.mockRejectedValue(Object.assign(new Error('refused'), { code }));

    const res = await get();

    expect(res.statusCode).toBe(httpStatus);
    expect(res.json()).toHaveProperty('error');
  });

  it('allows 60 reads a minute from one address and then throttles', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 61; i += 1) {
      statuses.push((await get()).statusCode);
    }

    expect(statuses.slice(0, 60).every(code => code === 200)).toBe(true);
    expect(statuses[60]).toBe(429);
  });
});
