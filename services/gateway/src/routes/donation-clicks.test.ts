import { status as grpcStatus } from '@grpc/grpc-js';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RescueV1 } from '@adopt-dont-shop/proto';

import type { RescueClient } from '../grpc-clients/rescue-client.js';

import { registerDonationClickRoutes } from './donation-clicks.js';

const RESCUE_ID = '3f1f1a52-6d0c-4a3b-9a3e-0d8c8d0b6a11';
const CLICK_URL = `/api/v1/rescues/${RESCUE_ID}/donation-clicks`;

const makeApp = async () => {
  const recordDonationClick = vi.fn().mockResolvedValue({});
  const getDonationClickCounts = vi.fn();
  const client = {
    recordDonationClick,
    getDonationClickCounts,
    close: vi.fn(),
  } as unknown as RescueClient;
  const app = Fastify({ logger: false });
  await registerDonationClickRoutes(app, { client });
  return { app, recordDonationClick, getDonationClickCounts };
};

describe('POST /api/v1/rescues/:rescueId/donation-clicks', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;

  beforeEach(async () => {
    ctx = await makeApp();
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  it('records a click from the rescue profile and answers 204 with no body', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: CLICK_URL,
      payload: { source: 'rescue_profile' },
    });

    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');
    expect(ctx.recordDonationClick).toHaveBeenCalledTimes(1);
    expect(ctx.recordDonationClick.mock.calls[0][0]).toEqual({
      rescueId: RESCUE_ID,
      source: RescueV1.DonationClickSource.DONATION_CLICK_SOURCE_RESCUE_PROFILE,
    });
  });

  it('records a click from a pet page', async () => {
    await ctx.app.inject({ method: 'POST', url: CLICK_URL, payload: { source: 'pet_page' } });

    expect(ctx.recordDonationClick.mock.calls[0][0]).toMatchObject({
      source: RescueV1.DonationClickSource.DONATION_CLICK_SOURCE_PET_PAGE,
    });
  });

  it('is public: it needs no sign-in', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: CLICK_URL,
      payload: { source: 'pet_page' },
    });

    expect(res.statusCode).toBe(204);
    expect(
      ctx.app.hasRoute({ method: 'POST', url: '/api/v1/rescues/:rescueId/donation-clicks' })
    ).toBe(true);
  });

  it('answers 204 for an unknown rescue too, since the service reports nothing either way', async () => {
    const unknown = '9b3c7c10-1c7e-4a5e-8f55-6c1f3a2b4d22';
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/rescues/${unknown}/donation-clicks`,
      payload: { source: 'pet_page' },
    });

    expect(res.statusCode).toBe(204);
  });

  it.each([
    ['a free-text source', { source: 'my own text' }],
    ['a missing source', {}],
    ['an unknown extra field', { source: 'pet_page', note: 'hello' }],
    ['a non-string source', { source: 7 }],
  ])('rejects %s with 400 and counts nothing', async (_label, payload) => {
    const res = await ctx.app.inject({ method: 'POST', url: CLICK_URL, payload });

    expect(res.statusCode).toBe(400);
    expect(ctx.recordDonationClick).not.toHaveBeenCalled();
  });

  it('rejects a rescue id that is not a UUID with 400', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/rescues/not-a-uuid/donation-clicks',
      payload: { source: 'pet_page' },
    });

    expect(res.statusCode).toBe(400);
    expect(ctx.recordDonationClick).not.toHaveBeenCalled();
  });

  it('rejects a request with no body with 400', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: CLICK_URL });

    expect(res.statusCode).toBe(400);
  });

  it('does not forward visitor identity beyond the gateway standard metadata', async () => {
    await ctx.app.inject({
      method: 'POST',
      url: CLICK_URL,
      payload: { source: 'pet_page' },
      headers: { 'x-user-id': 'forged' },
    });

    // The request message itself carries only the rescue and the source.
    expect(Object.keys(ctx.recordDonationClick.mock.calls[0][0] as object).sort()).toEqual([
      'rescueId',
      'source',
    ]);
  });

  it('maps an upstream outage to a generic 5xx without leaking detail', async () => {
    ctx.recordDonationClick.mockRejectedValueOnce(
      Object.assign(new Error('db down'), { code: grpcStatus.UNAVAILABLE, details: 'db down' })
    );

    const res = await ctx.app.inject({
      method: 'POST',
      url: CLICK_URL,
      payload: { source: 'pet_page' },
    });

    expect(res.statusCode).toBe(503);
    expect(res.body).not.toContain('db down');
  });

  it('rate-limits a single source address', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 40; i += 1) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: CLICK_URL,
        payload: { source: 'pet_page' },
        remoteAddress: '203.0.113.7',
      });
      statuses.push(res.statusCode);
    }

    expect(statuses[0]).toBe(204);
    expect(statuses).toContain(429);
    // Another address is unaffected: nothing is shared between visitors.
    const other = await ctx.app.inject({
      method: 'POST',
      url: CLICK_URL,
      payload: { source: 'pet_page' },
      remoteAddress: '203.0.113.8',
    });
    expect(other.statusCode).toBe(204);
  });
});

describe('GET /api/v1/analytics/donation-clicks', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;

  beforeEach(async () => {
    ctx = await makeApp();
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  it('returns the counts for the date range in the standard envelope', async () => {
    ctx.getDonationClickCounts.mockResolvedValueOnce({
      donationLinkSet: true,
      total: 13,
      rescueProfile: 4,
      petPage: 9,
    });

    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/analytics/donation-clicks?startDate=2026-11-01&endDate=2026-11-30',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      data: { donationLinkSet: true, total: 13, rescueProfile: 4, petPage: 9 },
    });
    expect(ctx.getDonationClickCounts.mock.calls[0][0]).toEqual({
      startDate: '2026-11-01',
      endDate: '2026-11-30',
    });
  });

  it('requires both dates', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/analytics/donation-clicks?startDate=2026-11-01',
    });

    expect(res.statusCode).toBe(400);
    expect(ctx.getDonationClickCounts).not.toHaveBeenCalled();
  });

  it('passes a permission failure from the service through as 403', async () => {
    ctx.getDonationClickCounts.mockRejectedValueOnce(
      Object.assign(new Error('nope'), { code: grpcStatus.PERMISSION_DENIED, details: 'nope' })
    );

    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/analytics/donation-clicks?startDate=2026-11-01&endDate=2026-11-30',
    });

    expect(res.statusCode).toBe(403);
  });
});
