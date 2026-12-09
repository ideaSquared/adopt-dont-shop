import type { Principal } from '@adopt-dont-shop/authz';
import type { Permission, RescueId, UserId } from '@adopt-dont-shop/lib.types';
import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getBillingStatus } from './billing-status-handlers.js';
import type { HandlerDeps } from './handlers.js';

const RESCUE_ID = 'rsc-1';
const DAY_MS = 24 * 60 * 60 * 1000;
const FAILED_AT = new Date('2026-07-10T09:00:00.000Z');
const PERIOD_END = new Date('2026-08-01T00:00:00.000Z');

const admin = (overrides: Partial<Principal> = {}): Principal => ({
  userId: 'usr-admin' as UserId,
  roles: ['rescue_staff'],
  permissions: ['rescue.billing.read' as Permission],
  rescueId: RESCUE_ID as RescueId,
  ...overrides,
});

type Row = {
  rescue_id: string;
  provider_subscription_id: string | null;
  status: string | null;
  price_pence: number | null;
  promotion_code: string | null;
  current_period_end: Date | null;
  cancel_at_period_end: boolean | null;
  pending_plan: string | null;
  past_due_since: Date | null;
};

const row = (overrides: Partial<Row> = {}): Row => ({
  rescue_id: RESCUE_ID,
  provider_subscription_id: 'sub_secret',
  status: 'active',
  price_pence: 1234,
  promotion_code: 'CHARITY-2026',
  current_period_end: PERIOD_END,
  cancel_at_period_end: false,
  pending_plan: null,
  past_due_since: null,
  ...overrides,
});

function makeWorld(rows: Row[]) {
  const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows }));
  const pool = { query, connect: vi.fn() };
  const deps: HandlerDeps = {
    pool: pool as unknown as Pool,
    nats: {
      publish: vi.fn(),
      jetstream: () => ({ publish: vi.fn() }),
    } as unknown as NatsConnection,
    billingEnabled: true,
  };
  return { deps, query, pool };
}

const request = (rescueId = RESCUE_ID) => ({ rescueId });

describe('getBillingStatus', () => {
  let w: ReturnType<typeof makeWorld>;
  beforeEach(() => {
    w = makeWorld([row()]);
  });

  describe('who may read it', () => {
    it('refuses staff without the billing permission', async () => {
      const staff = admin({ permissions: ['staff.read' as Permission] });

      await expect(getBillingStatus(w.deps, staff, request())).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
      expect(w.query).not.toHaveBeenCalled();
    });

    it("refuses another rescue's billing admin", async () => {
      const other = admin({ rescueId: 'rsc-2' as RescueId });

      await expect(getBillingStatus(w.deps, other, request())).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
    });

    it('refuses a platform admin, whose own permissions no longer stand in for billing', async () => {
      const platformAdmin = admin({
        roles: ['admin'],
        rescueId: undefined,
        permissions: ['admin.dashboard', 'admin.system_settings'] as Permission[],
      });

      await expect(getBillingStatus(w.deps, platformAdmin, request())).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
    });
  });

  describe('the double gate and the request', () => {
    it('refuses while billing is switched off', async () => {
      const off = { ...w.deps, billingEnabled: false };

      await expect(getBillingStatus(off, admin(), request())).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
      });
    });

    it('needs a rescue id', async () => {
      await expect(getBillingStatus(w.deps, admin(), request(''))).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
      });
    });

    it('reports a rescue that does not exist', async () => {
      const gone = makeWorld([]);

      await expect(getBillingStatus(gone.deps, admin(), request())).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });
  });

  describe('what it reports', () => {
    it('says none when the rescue has no subscription on record', async () => {
      const none = makeWorld([
        row({
          provider_subscription_id: null,
          status: null,
          price_pence: null,
          promotion_code: null,
          current_period_end: null,
          cancel_at_period_end: null,
        }),
      ]);

      const res = await getBillingStatus(none.deps, admin(), request());

      expect(res).toEqual({ status: 'none', cancelAtPeriodEnd: false });
    });

    it('reports an active subscription and the end of its paid period', async () => {
      const res = await getBillingStatus(w.deps, admin(), request());

      expect(res).toEqual({
        status: 'active',
        currentPeriodEnd: PERIOD_END.toISOString(),
        cancelAtPeriodEnd: false,
      });
    });

    it('says when the plan ends for a cancel that is waiting for the end of the period', async () => {
      const cancelling = makeWorld([row({ cancel_at_period_end: true, pending_plan: 'growth' })]);

      const res = await getBillingStatus(cancelling.deps, admin(), request());

      expect(res).toMatchObject({
        cancelAtPeriodEnd: true,
        pendingPlan: 'growth',
        planEndsAt: PERIOD_END.toISOString(),
      });
    });

    it('gives a failed payment seven days from the first failure', async () => {
      const overdue = makeWorld([
        row({ status: 'past_due', past_due_since: FAILED_AT, current_period_end: null }),
      ]);

      const res = await getBillingStatus(overdue.deps, admin(), request());

      expect(res.status).toBe('past_due');
      expect(res.planEndsAt).toBe(new Date(FAILED_AT.getTime() + 7 * DAY_MS).toISOString());
    });

    it('ends a failed-payment plan at the grace period even when the unpaid period ends later', async () => {
      const laterEnd = new Date(FAILED_AT.getTime() + 20 * DAY_MS);
      const overdue = makeWorld([
        row({ status: 'past_due', past_due_since: FAILED_AT, current_period_end: laterEnd }),
      ]);

      const res = await getBillingStatus(overdue.deps, admin(), request());

      expect(res.planEndsAt).toBe(new Date(FAILED_AT.getTime() + 7 * DAY_MS).toISOString());
    });

    it('keeps a canceled plan until the end of the paid period', async () => {
      const canceled = makeWorld([row({ status: 'canceled' })]);

      const res = await getBillingStatus(canceled.deps, admin(), request());

      expect(res).toMatchObject({ status: 'canceled', planEndsAt: PERIOD_END.toISOString() });
    });

    it('never reveals the provider id, the price or the promotion code', async () => {
      const res = await getBillingStatus(w.deps, admin(), request());

      expect(JSON.stringify(res)).not.toMatch(/sub_secret|1234|CHARITY-2026/);
      expect(Object.keys(res).sort()).toEqual(['cancelAtPeriodEnd', 'currentPeriodEnd', 'status']);
    });

    it('only reads: no transaction and nothing published', async () => {
      await getBillingStatus(w.deps, admin(), request());

      expect(w.pool.connect).not.toHaveBeenCalled();
      expect(w.query.mock.calls.every(([sql]) => /^\s*SELECT/i.test(String(sql)))).toBe(true);
    });
  });
});
