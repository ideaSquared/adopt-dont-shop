import type { Principal } from '@adopt-dont-shop/authz';
import type { Permission, UserId } from '@adopt-dont-shop/lib.types';
import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { applyBillingEvent } from './billing-handlers.js';
import type { HandlerDeps } from './handlers.js';

const BILLING_SYSTEM: Principal = {
  userId: 'svc-billing' as UserId,
  roles: [],
  permissions: ['rescue.billing.events.apply' as Permission],
};

const STAFF: Principal = {
  userId: 'usr-staff' as UserId,
  roles: ['rescue_staff'],
  permissions: ['staff.read' as Permission],
};

const RESCUE_ID = 'rsc-1';
const T0 = '2026-07-01T10:00:00.000Z';
const PERIOD_END = '2026-08-01T00:00:00.000Z';

type RescueFixture = { plan: string; plan_expires_at: Date | null; plan_override: boolean };
type SubFixture = {
  provider_subscription_id: string;
  status: string;
  past_due_since: Date | null;
  updated_at: Date;
  promotion_code: string | null;
  current_period_end: Date | null;
};

type World = {
  rescue?: RescueFixture;
  sub?: SubFixture;
  eventSeen?: boolean;
};

function makeWorld(initial: World = {}) {
  const world: World = {
    rescue: { plan: 'free', plan_expires_at: null, plan_override: false },
    ...initial,
  };
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const published: Array<{ subject: string; payload: Record<string, unknown> }> = [];

  const client = {
    release: vi.fn(),
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (/INSERT INTO rescue\.billing_events/.test(sql)) {
        return world.eventSeen
          ? { rows: [], rowCount: 0 }
          : { rows: [{ event_id: 'x' }], rowCount: 1 };
      }
      if (/FROM rescue\.rescues/.test(sql) && /FOR UPDATE/.test(sql)) {
        return { rows: world.rescue ? [world.rescue] : [] };
      }
      if (/FROM rescue\.billing_subscriptions/.test(sql)) {
        return { rows: world.sub ? [world.sub] : [] };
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
  };

  const sqlCalls = (pattern: RegExp) => calls.filter(c => pattern.test(c.sql));
  return { deps, calls, published, sqlCalls };
}

const event = (overrides: Record<string, unknown> = {}) => ({
  eventId: 'evt_1',
  eventType: 'customer.subscription.updated',
  rescueId: RESCUE_ID,
  occurredAt: T0,
  providerSubscriptionId: 'sub_1',
  plan: 'growth',
  status: 'active',
  currentPeriodEnd: PERIOD_END,
  cancelAtPeriodEnd: false,
  startsSubscription: false,
  ...overrides,
});

// Params of the UPDATE rescue.rescues statement: [plan, planExpiresAt, rescueId].
const rescueUpdate = (w: ReturnType<typeof makeWorld>) => {
  const call = w.sqlCalls(/UPDATE rescue\.rescues/)[0];
  return call && { plan: call.params[0], planExpiresAt: call.params[1] as Date | null };
};

// Params of the subscription upsert, by name.
const subscriptionUpsert = (w: ReturnType<typeof makeWorld>) => {
  const p = w.sqlCalls(/INSERT INTO rescue\.billing_subscriptions/)[0]?.params ?? [];
  return {
    rescueId: p[0],
    providerSubscriptionId: p[1],
    plan: p[2],
    status: p[3],
    pricePence: p[4],
    periodEnd: p[5],
    cancelAtPeriodEnd: p[6],
    pendingPlan: p[7],
    pastDueSince: p[8],
    promotionCode: p[9],
    updatedAt: p[10],
  };
};

describe('applyBillingEvent', () => {
  let w: ReturnType<typeof makeWorld>;
  beforeEach(() => {
    w = makeWorld();
  });

  describe('who may call it', () => {
    it('refuses a rescue staff member', async () => {
      await expect(applyBillingEvent(w.deps, STAFF, event())).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
      expect(w.calls).toHaveLength(0);
    });

    it('accepts the billing system principal', async () => {
      await expect(applyBillingEvent(w.deps, BILLING_SYSTEM, event())).resolves.toMatchObject({
        outcome: 'applied',
      });
    });
  });

  describe('validation', () => {
    it.each([
      ['a missing event id', { eventId: '' }],
      ['a missing rescue id', { rescueId: '' }],
      ['the free plan (nothing is bought for free)', { plan: 'free' }],
      ['an unknown plan', { plan: 'platinum' }],
      ['an unknown status', { status: 'weird' }],
      ['an unparseable event time', { occurredAt: 'yesterday' }],
      ['an active subscription with no period end', { currentPeriodEnd: undefined }],
      ['an unknown pending plan', { pendingPlan: 'platinum' }],
      ['a negative price', { pricePence: -1 }],
    ])('rejects %s', async (_name, overrides) => {
      await expect(
        applyBillingEvent(w.deps, BILLING_SYSTEM, event(overrides))
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      expect(w.calls).toHaveLength(0);
    });
  });

  it('is a no-op for an event it has already seen', async () => {
    w = makeWorld({ eventSeen: true });
    const res = await applyBillingEvent(w.deps, BILLING_SYSTEM, event());
    expect(res.outcome).toBe('duplicate');
    expect(w.sqlCalls(/UPDATE rescue\.rescues/)).toHaveLength(0);
    expect(w.sqlCalls(/billing_subscriptions/)).toHaveLength(0);
    expect(w.published).toHaveLength(0);
  });

  it('fails for a rescue that does not exist', async () => {
    w = makeWorld({ rescue: undefined });
    await expect(applyBillingEvent(w.deps, BILLING_SYSTEM, event())).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  describe('an active subscription', () => {
    it('puts the rescue on the paid plan until the period end', async () => {
      const res = await applyBillingEvent(w.deps, BILLING_SYSTEM, event());
      expect(res.outcome).toBe('applied');
      expect(rescueUpdate(w)).toEqual({ plan: 'growth', planExpiresAt: new Date(PERIOD_END) });
    });

    it('records the subscription, price, pending plan and promotion code', async () => {
      await applyBillingEvent(
        w.deps,
        BILLING_SYSTEM,
        event({
          pricePence: 1234,
          pendingPlan: 'growth',
          plan: 'professional',
          promotionCode: 'CHARITY',
        })
      );
      expect(subscriptionUpsert(w)).toMatchObject({
        rescueId: RESCUE_ID,
        providerSubscriptionId: 'sub_1',
        plan: 'professional',
        status: 'active',
        pricePence: 1234,
        pendingPlan: 'growth',
        promotionCode: 'CHARITY',
        updatedAt: new Date(T0),
      });
    });

    it('publishes the plan change and an audit event with no actor', async () => {
      await applyBillingEvent(w.deps, BILLING_SYSTEM, event());
      const subjects = w.published.map(p => p.subject);
      expect(subjects).toContain('rescue.planUpdated');
      expect(subjects).toContain('rescue.actionTaken');
      const audit = w.published.find(p => p.subject === 'rescue.actionTaken')?.payload;
      expect(audit?.actorUserId).toBeUndefined();
      expect(audit?.payload).toMatchObject({
        setting: 'plan',
        source: 'billing',
        fromPlan: 'free',
        toPlan: 'growth',
      });
    });

    it('publishes nothing when the event changes neither the plan nor the expiry', async () => {
      w = makeWorld({
        rescue: { plan: 'growth', plan_expires_at: new Date(PERIOD_END), plan_override: false },
      });
      const res = await applyBillingEvent(w.deps, BILLING_SYSTEM, event());
      expect(res.outcome).toBe('applied');
      expect(w.published).toHaveLength(0);
    });
  });

  describe('the admin override', () => {
    beforeEach(() => {
      w = makeWorld({
        rescue: { plan: 'professional', plan_expires_at: null, plan_override: true },
      });
    });

    it('leaves the plan alone while the override is set', async () => {
      const res = await applyBillingEvent(w.deps, BILLING_SYSTEM, event());
      expect(res.outcome).toBe('override');
      expect(w.sqlCalls(/UPDATE rescue\.rescues/)).toHaveLength(0);
      expect(w.published).toHaveLength(0);
    });

    it('still records the subscription so removing the override can follow it', async () => {
      await applyBillingEvent(w.deps, BILLING_SYSTEM, event());
      expect(w.sqlCalls(/INSERT INTO rescue\.billing_subscriptions/)).toHaveLength(1);
    });
  });

  describe('late and out-of-order events', () => {
    const existing: SubFixture = {
      provider_subscription_id: 'sub_1',
      status: 'active',
      past_due_since: null,
      updated_at: new Date('2026-07-02T00:00:00.000Z'),
      promotion_code: null,
      current_period_end: new Date(PERIOD_END),
    };

    it('ignores an event older than the state already applied', async () => {
      w = makeWorld({ sub: existing });
      const res = await applyBillingEvent(w.deps, BILLING_SYSTEM, event({ occurredAt: T0 }));
      expect(res.outcome).toBe('stale');
      expect(w.sqlCalls(/UPDATE rescue\.rescues/)).toHaveLength(0);
      expect(w.sqlCalls(/INSERT INTO rescue\.billing_subscriptions/)).toHaveLength(0);
      expect(w.published).toHaveLength(0);
    });

    it('applies an event at the same instant (providers stamp whole seconds)', async () => {
      w = makeWorld({ sub: existing });
      const res = await applyBillingEvent(
        w.deps,
        BILLING_SYSTEM,
        event({ occurredAt: existing.updated_at.toISOString() })
      );
      expect(res.outcome).toBe('applied');
    });
  });

  describe('a replaced subscription', () => {
    const stored = (overrides: Partial<SubFixture> = {}): SubFixture => ({
      provider_subscription_id: 'sub_B',
      status: 'active',
      past_due_since: null,
      updated_at: new Date(T0),
      promotion_code: null,
      current_period_end: new Date(PERIOD_END),
      ...overrides,
    });
    const LATER = '2026-07-20T00:00:00.000Z';

    it('ignores the end of an old subscription once a newer one is stored', async () => {
      w = makeWorld({
        rescue: { plan: 'growth', plan_expires_at: new Date(PERIOD_END), plan_override: false },
        sub: stored(),
      });
      const res = await applyBillingEvent(
        w.deps,
        BILLING_SYSTEM,
        event({
          eventId: 'evt_old_ends',
          eventType: 'customer.subscription.deleted',
          providerSubscriptionId: 'sub_A',
          status: 'canceled',
          occurredAt: LATER,
        })
      );
      expect(res.outcome).toBe('superseded');
      expect(w.sqlCalls(/UPDATE rescue\.rescues/)).toHaveLength(0);
      expect(w.sqlCalls(/INSERT INTO rescue\.billing_subscriptions/)).toHaveLength(0);
      expect(w.published).toHaveLength(0);
    });

    it('switches to a new subscription that starts while the old one is still stored', async () => {
      w = makeWorld({ sub: stored({ provider_subscription_id: 'sub_A' }) });
      const res = await applyBillingEvent(
        w.deps,
        BILLING_SYSTEM,
        event({
          eventId: 'evt_new_starts',
          providerSubscriptionId: 'sub_B',
          startsSubscription: true,
          occurredAt: LATER,
        })
      );
      expect(res.outcome).toBe('applied');
      expect(subscriptionUpsert(w).providerSubscriptionId).toBe('sub_B');
    });

    it('ignores a non-cancelling event from an old subscription once a newer one is stored', async () => {
      w = makeWorld({
        rescue: { plan: 'growth', plan_expires_at: new Date(PERIOD_END), plan_override: false },
        sub: stored(),
      });
      const res = await applyBillingEvent(
        w.deps,
        BILLING_SYSTEM,
        event({
          eventId: 'evt_old_runs_out',
          providerSubscriptionId: 'sub_A',
          cancelAtPeriodEnd: true,
          occurredAt: LATER,
        })
      );
      expect(res.outcome).toBe('superseded');
      expect(w.sqlCalls(/INSERT INTO rescue\.billing_subscriptions/)).toHaveLength(0);
      expect(w.sqlCalls(/UPDATE rescue\.rescues/)).toHaveLength(0);
    });

    it('does not let the old subscription become the stored one, so its later deletion stays ignored', async () => {
      // B is stored. A's update is ignored, so B is still what is stored when A's deletion
      // arrives, and that is ignored too.
      w = makeWorld({ sub: stored() });
      await applyBillingEvent(
        w.deps,
        BILLING_SYSTEM,
        event({ eventId: 'evt_a_update', providerSubscriptionId: 'sub_A', occurredAt: LATER })
      );
      const res = await applyBillingEvent(
        w.deps,
        BILLING_SYSTEM,
        event({
          eventId: 'evt_a_deleted',
          providerSubscriptionId: 'sub_A',
          status: 'canceled',
          occurredAt: '2026-07-25T00:00:00.000Z',
        })
      );
      expect(res.outcome).toBe('superseded');
      expect(w.sqlCalls(/INSERT INTO rescue\.billing_subscriptions/)).toHaveLength(0);
    });

    it('lets a different subscription take over once the stored one is canceled, even without a creation event', async () => {
      w = makeWorld({ sub: stored({ provider_subscription_id: 'sub_A', status: 'canceled' }) });
      const res = await applyBillingEvent(
        w.deps,
        BILLING_SYSTEM,
        event({ eventId: 'evt_b_update', providerSubscriptionId: 'sub_B', occurredAt: LATER })
      );
      expect(res.outcome).toBe('applied');
      expect(subscriptionUpsert(w).providerSubscriptionId).toBe('sub_B');
    });

    it('still applies the end of the stored subscription itself', async () => {
      w = makeWorld({ sub: stored({ provider_subscription_id: 'sub_A' }) });
      const res = await applyBillingEvent(
        w.deps,
        BILLING_SYSTEM,
        event({
          eventId: 'evt_ends',
          providerSubscriptionId: 'sub_A',
          status: 'canceled',
          occurredAt: LATER,
        })
      );
      expect(res.outcome).toBe('applied');
      expect(subscriptionUpsert(w).status).toBe('canceled');
    });
  });

  describe('cancelling', () => {
    it('keeps the plan to the period end when cancel-at-period-end is set', async () => {
      await applyBillingEvent(w.deps, BILLING_SYSTEM, event({ cancelAtPeriodEnd: true }));
      expect(rescueUpdate(w)).toEqual({ plan: 'growth', planExpiresAt: new Date(PERIOD_END) });
      expect(subscriptionUpsert(w).cancelAtPeriodEnd).toBe(true);
    });

    it('keeps the plan to the period end when the subscription is deleted', async () => {
      await applyBillingEvent(
        w.deps,
        BILLING_SYSTEM,
        event({ eventType: 'customer.subscription.deleted', status: 'canceled' })
      );
      expect(rescueUpdate(w)).toEqual({ plan: 'growth', planExpiresAt: new Date(PERIOD_END) });
    });
  });

  describe('failed payment', () => {
    const DAY = 24 * 60 * 60 * 1000;

    it('gives a 7-day grace period from the first failure', async () => {
      await applyBillingEvent(
        w.deps,
        BILLING_SYSTEM,
        event({ status: 'past_due', currentPeriodEnd: '2026-06-30T00:00:00.000Z' })
      );
      expect(rescueUpdate(w)).toEqual({
        plan: 'growth',
        planExpiresAt: new Date(new Date(T0).getTime() + 7 * DAY),
      });
    });

    it('does not let the unpaid period after a failed renewal extend the grace period', async () => {
      await applyBillingEvent(
        w.deps,
        BILLING_SYSTEM,
        event({ status: 'past_due', currentPeriodEnd: PERIOD_END })
      );
      expect(rescueUpdate(w)?.planExpiresAt).toEqual(new Date(new Date(T0).getTime() + 7 * DAY));
    });

    it('ends the plan at the grace period when the failed subscription is then canceled', async () => {
      w = makeWorld({
        rescue: {
          plan: 'growth',
          plan_expires_at: new Date(new Date(T0).getTime() + 7 * DAY),
          plan_override: false,
        },
        sub: {
          provider_subscription_id: 'sub_1',
          status: 'past_due',
          past_due_since: new Date(T0),
          updated_at: new Date(T0),
          promotion_code: null,
          current_period_end: new Date(PERIOD_END),
        },
      });
      await applyBillingEvent(
        w.deps,
        BILLING_SYSTEM,
        event({
          eventId: 'evt_4',
          eventType: 'customer.subscription.deleted',
          status: 'canceled',
          occurredAt: '2026-07-10T00:00:00.000Z',
        })
      );
      expect(rescueUpdate(w)).toBeUndefined();
      expect(subscriptionUpsert(w).pastDueSince).toEqual(new Date(T0));
    });

    it('does not restart the grace period on a repeat failure', async () => {
      const firstFailure = new Date('2026-07-01T10:00:00.000Z');
      w = makeWorld({
        sub: {
          provider_subscription_id: 'sub_1',
          status: 'past_due',
          past_due_since: firstFailure,
          updated_at: firstFailure,
          promotion_code: null,
          current_period_end: new Date('2026-06-30T00:00:00.000Z'),
        },
      });
      await applyBillingEvent(
        w.deps,
        BILLING_SYSTEM,
        event({
          eventId: 'evt_2',
          status: 'past_due',
          occurredAt: '2026-07-04T10:00:00.000Z',
          currentPeriodEnd: '2026-06-30T00:00:00.000Z',
        })
      );
      expect(rescueUpdate(w)?.planExpiresAt).toEqual(new Date(firstFailure.getTime() + 7 * DAY));
    });

    it('clears the grace period and extends the plan when payment recovers', async () => {
      w = makeWorld({
        sub: {
          provider_subscription_id: 'sub_1',
          status: 'past_due',
          past_due_since: new Date(T0),
          updated_at: new Date(T0),
          promotion_code: null,
          current_period_end: new Date('2026-06-30T00:00:00.000Z'),
        },
      });
      await applyBillingEvent(
        w.deps,
        BILLING_SYSTEM,
        event({ eventId: 'evt_3', occurredAt: '2026-07-03T00:00:00.000Z' })
      );
      expect(rescueUpdate(w)?.planExpiresAt).toEqual(new Date(PERIOD_END));
      expect(subscriptionUpsert(w).pastDueSince).toBeNull();
    });
  });
});
