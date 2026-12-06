import type { Principal } from '@adopt-dont-shop/authz';
import type { Permission, PlanCatalogueEntry, RescueId, UserId } from '@adopt-dont-shop/lib.types';
import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createCheckoutSession } from './checkout-handlers.js';
import type { HandlerDeps } from './handlers.js';

const RESCUE_ID = 'rsc-1';
const SUCCESS_URL = 'https://rescue.example.test/plan?checkout=done';
const CANCEL_URL = 'https://rescue.example.test/plan';

const principal = (overrides: Partial<Principal> = {}): Principal => ({
  userId: 'usr-admin' as UserId,
  roles: ['rescue_staff'],
  permissions: ['rescue.billing.manage' as Permission],
  rescueId: RESCUE_ID as RescueId,
  ...overrides,
});

// Obviously fake prices: the real catalogue has none yet.
const CATALOGUE: ReadonlyArray<PlanCatalogueEntry> = [
  { planKey: 'free', status: 'published', pricing: null },
  { planKey: 'growth', status: 'published', pricing: { amountPence: 1234, interval: 'month' } },
  { planKey: 'professional', status: 'draft', pricing: { amountPence: 4321, interval: 'month' } },
];

const request = (overrides: Record<string, unknown> = {}) => ({
  rescueId: RESCUE_ID,
  plan: 'growth',
  successUrl: SUCCESS_URL,
  cancelUrl: CANCEL_URL,
  ...overrides,
});

function makeWorld(options: { rescueExists?: boolean } = {}) {
  const rescueExists = options.rescueExists ?? true;
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const published: Array<{ subject: string; payload: Record<string, unknown> }> = [];

  const client = {
    release: vi.fn(),
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (/FROM rescue\.rescues/.test(sql)) {
        return { rows: rescueExists ? [{ rescue_id: RESCUE_ID }] : [] };
      }
      return { rows: [], rowCount: 1 };
    }),
  };
  const pool = { connect: vi.fn().mockResolvedValue(client), query: vi.fn() };
  const publish = vi.fn((subject: string, data: Uint8Array) => {
    published.push({
      subject,
      payload: (JSON.parse(new TextDecoder().decode(data)) as { payload: Record<string, unknown> })
        .payload,
    });
  });
  const nats = { publish, jetstream: () => ({ publish }) };
  const deps: HandlerDeps = {
    pool: pool as unknown as Pool,
    nats: nats as unknown as NatsConnection,
    billingEnabled: true,
    planCatalogue: CATALOGUE,
  };
  return { deps, calls, published };
}

describe('createCheckoutSession', () => {
  let w: ReturnType<typeof makeWorld>;
  beforeEach(() => {
    w = makeWorld();
  });

  describe('who may start a checkout', () => {
    it('refuses staff without the billing permission', async () => {
      const staff = principal({ permissions: ['staff.read' as Permission] });

      await expect(createCheckoutSession(w.deps, staff, request())).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
      expect(w.calls).toHaveLength(0);
    });

    it('refuses a billing admin of another rescue', async () => {
      const other = principal({ rescueId: 'rsc-2' as RescueId });

      await expect(createCheckoutSession(w.deps, other, request())).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
      expect(w.calls).toHaveLength(0);
    });

    it('refuses a platform admin, whose own permissions no longer stand in for billing', async () => {
      const platformAdmin = principal({
        roles: ['admin'],
        rescueId: undefined,
        permissions: ['admin.dashboard', 'admin.system_settings'] as Permission[],
      });

      await expect(createCheckoutSession(w.deps, platformAdmin, request())).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
    });

    it('lets a rescue admin start a checkout for their own rescue', async () => {
      await expect(createCheckoutSession(w.deps, principal(), request())).resolves.toBeDefined();
    });
  });

  describe('the double gate', () => {
    it('refuses while billing is switched off', async () => {
      const off = { ...w.deps, billingEnabled: false };

      await expect(createCheckoutSession(off, principal(), request())).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
        message: expect.stringContaining('billing is not enabled'),
      });
      expect(w.calls).toHaveLength(0);
    });

    it('treats billing as off when the flag is not set at all', async () => {
      const unset = { ...w.deps, billingEnabled: undefined };

      await expect(createCheckoutSession(unset, principal(), request())).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
      });
    });

    it('answers a caller without permission before it says anything about billing being off', async () => {
      const off = { ...w.deps, billingEnabled: false };
      const staff = principal({ permissions: [] });

      await expect(createCheckoutSession(off, staff, request())).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
    });
  });

  describe('which plans can be bought', () => {
    it.each([[''], ['platinum'], ['GROWTH']])('rejects the unknown plan "%s"', async plan => {
      await expect(
        createCheckoutSession(w.deps, principal(), request({ plan }))
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    });

    it('cannot buy the free plan', async () => {
      await expect(
        createCheckoutSession(w.deps, principal(), request({ plan: 'free' }))
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    });

    it('cannot buy a draft plan, even with a price', async () => {
      await expect(
        createCheckoutSession(w.deps, principal(), request({ plan: 'professional' }))
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    });

    it('cannot buy a published plan that has no price yet', async () => {
      const unpriced = {
        ...w.deps,
        planCatalogue: [{ planKey: 'growth', status: 'published', pricing: null }] as const,
      };

      await expect(createCheckoutSession(unpriced, principal(), request())).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
      });
    });

    it('cannot buy anything from the real catalogue until prices are set', async () => {
      const real = { ...w.deps, planCatalogue: undefined };

      for (const plan of ['growth', 'professional']) {
        await expect(
          createCheckoutSession(real, principal(), request({ plan }))
        ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
      }
    });
  });

  describe('starting a checkout', () => {
    it('returns a stub session that sends the person to the success URL', async () => {
      const res = await createCheckoutSession(w.deps, principal(), request());

      expect(res.sessionId).toMatch(/^cs_stub_[0-9a-f-]{36}$/);
      const url = new URL(res.url);
      expect(url.origin + url.pathname).toBe('https://rescue.example.test/plan');
      expect(url.searchParams.get('checkout')).toBe('done');
      expect(url.searchParams.get('checkout_session')).toBe(res.sessionId);
    });

    it('does not change the rescue or its plan', async () => {
      await createCheckoutSession(w.deps, principal(), request());

      expect(
        w.calls.filter(c => /^\s*(INSERT|UPDATE|DELETE)/i.test(c.sql) && !/outbox/.test(c.sql))
      ).toHaveLength(0);
    });

    it('gives each request its own session', async () => {
      const first = await createCheckoutSession(w.deps, principal(), request());
      const second = await createCheckoutSession(w.deps, principal(), request());

      expect(first.sessionId).not.toBe(second.sessionId);
    });

    it('records who asked for which plan in the audit trail', async () => {
      const res = await createCheckoutSession(w.deps, principal(), request());

      const audit = w.published.find(p => p.payload.aggregateId === RESCUE_ID);
      expect(audit?.payload).toMatchObject({
        aggregateType: 'rescue',
        aggregateId: RESCUE_ID,
        actorUserId: 'usr-admin',
        payload: {
          setting: 'checkout',
          source: 'billing',
          plan: 'growth',
          sessionId: res.sessionId,
        },
      });
    });

    it('accepts and records a promotion code, trimmed', async () => {
      await createCheckoutSession(
        w.deps,
        principal(),
        request({ promotionCode: '  CHARITY-2026 ' })
      );

      const audit = w.published.find(p => p.payload.aggregateId === RESCUE_ID);
      expect(audit?.payload.payload).toMatchObject({ promotionCode: 'CHARITY-2026' });
    });

    it('records no promotion code when none was given', async () => {
      await createCheckoutSession(w.deps, principal(), request());

      const audit = w.published.find(p => p.payload.aggregateId === RESCUE_ID);
      expect(audit?.payload.payload).toMatchObject({ promotionCode: null });
    });

    it.each([['has spaces'], ['semi;colon'], ['x'.repeat(65)]])(
      'rejects the malformed promotion code "%s"',
      async promotionCode => {
        await expect(
          createCheckoutSession(w.deps, principal(), request({ promotionCode }))
        ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
        expect(w.published).toHaveLength(0);
      }
    );

    it('treats a blank promotion code as none', async () => {
      await createCheckoutSession(w.deps, principal(), request({ promotionCode: '   ' }));

      const audit = w.published.find(p => p.payload.aggregateId === RESCUE_ID);
      expect(audit?.payload.payload).toMatchObject({ promotionCode: null });
    });

    it.each([['not a url'], ['javascript:alert(1)'], ['']])(
      'rejects the return URL "%s"',
      async successUrl => {
        await expect(
          createCheckoutSession(w.deps, principal(), request({ successUrl }))
        ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      }
    );

    it('reports a rescue that does not exist', async () => {
      const gone = makeWorld({ rescueExists: false });

      await expect(createCheckoutSession(gone.deps, principal(), request())).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      expect(gone.published).toHaveLength(0);
    });
  });
});
