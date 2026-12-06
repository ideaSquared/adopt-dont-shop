import { describe, expect, it } from 'vitest';

import { mapStripeEvent } from './stripe-event.js';

const RESCUE_ID = '5b1c2d3e-0000-4000-8000-000000000001';
const CREATED = 1_782_900_000; // seconds
const PERIOD_END = 1_785_600_000;

const subscriptionEvent = (
  overrides: { type?: string; object?: Record<string, unknown>; id?: string } = {}
) => ({
  id: overrides.id ?? 'evt_1',
  type: overrides.type ?? 'customer.subscription.updated',
  created: CREATED,
  data: {
    object: {
      id: 'sub_1',
      status: 'active',
      current_period_end: PERIOD_END,
      cancel_at_period_end: false,
      metadata: { rescue_id: RESCUE_ID, plan: 'growth' },
      ...overrides.object,
    },
  },
});

describe('mapStripeEvent', () => {
  it('maps an active subscription onto the normalised request', () => {
    expect(mapStripeEvent(subscriptionEvent())).toEqual({
      kind: 'apply',
      request: {
        eventId: 'evt_1',
        eventType: 'customer.subscription.updated',
        rescueId: RESCUE_ID,
        occurredAt: new Date(CREATED * 1000).toISOString(),
        providerSubscriptionId: 'sub_1',
        plan: 'growth',
        status: 'active',
        currentPeriodEnd: new Date(PERIOD_END * 1000).toISOString(),
        cancelAtPeriodEnd: false,
        startsSubscription: false,
      },
    });
  });

  it.each([
    ['customer.subscription.created'],
    ['customer.subscription.updated'],
    ['customer.subscription.deleted'],
  ])('handles %s', type => {
    expect(mapStripeEvent(subscriptionEvent({ type }))).toMatchObject({ kind: 'apply' });
  });

  it('flags only a creation event as starting the subscription', () => {
    const starts = (type: string) => {
      const result = mapStripeEvent(subscriptionEvent({ type }));
      return result.kind === 'apply' && result.request.startsSubscription;
    };
    expect(starts('customer.subscription.created')).toBe(true);
    expect(starts('customer.subscription.updated')).toBe(false);
    expect(starts('customer.subscription.deleted')).toBe(false);
  });

  it.each([
    ['active', 'active'],
    ['trialing', 'active'],
    ['past_due', 'past_due'],
    ['unpaid', 'past_due'],
    ['canceled', 'canceled'],
  ])('maps the provider status %s to %s', (status, expected) => {
    const result = mapStripeEvent(subscriptionEvent({ object: { status } }));
    expect(result).toMatchObject({ kind: 'apply', request: { status: expected } });
  });

  it('treats a deleted subscription as cancelled whatever its last status said', () => {
    const result = mapStripeEvent(
      subscriptionEvent({ type: 'customer.subscription.deleted', object: { status: 'active' } })
    );
    expect(result).toMatchObject({ kind: 'apply', request: { status: 'canceled' } });
  });

  it('carries cancel-at-period-end, a pending plan, the price and a promotion code', () => {
    const result = mapStripeEvent(
      subscriptionEvent({
        object: {
          cancel_at_period_end: true,
          metadata: {
            rescue_id: RESCUE_ID,
            plan: 'professional',
            pending_plan: 'growth',
            promotion_code: 'CHARITY',
          },
          items: { data: [{ price: { unit_amount: 4900 } }] },
        },
      })
    );
    expect(result).toMatchObject({
      kind: 'apply',
      request: {
        plan: 'professional',
        cancelAtPeriodEnd: true,
        pendingPlan: 'growth',
        promotionCode: 'CHARITY',
        pricePence: 4900,
      },
    });
  });

  it('leaves the period end out when the provider sends none', () => {
    const result = mapStripeEvent(
      subscriptionEvent({ object: { status: 'past_due', current_period_end: undefined } })
    );
    expect(result).toMatchObject({ kind: 'apply' });
    expect(result.kind === 'apply' && result.request.currentPeriodEnd).toBeUndefined();
  });

  describe('events it cannot act on are ignored, not failed', () => {
    it('ignores a type it does not handle', () => {
      expect(mapStripeEvent(subscriptionEvent({ type: 'charge.succeeded' }))).toEqual({
        kind: 'ignored',
      });
    });

    it('ignores a subscription with no rescue attached', () => {
      const result = mapStripeEvent(
        subscriptionEvent({ object: { metadata: { plan: 'growth' } } })
      );
      expect(result).toEqual({ kind: 'ignored' });
    });

    it('ignores a rescue id that is not a uuid', () => {
      const result = mapStripeEvent(
        subscriptionEvent({ object: { metadata: { rescue_id: 'nope', plan: 'growth' } } })
      );
      expect(result).toEqual({ kind: 'ignored' });
    });

    it('ignores a plan that is not a paid plan', () => {
      const result = mapStripeEvent(
        subscriptionEvent({ object: { metadata: { rescue_id: RESCUE_ID, plan: 'free' } } })
      );
      expect(result).toEqual({ kind: 'ignored' });
    });

    it.each([['active'], ['canceled']])(
      'ignores a %s subscription that carries no period end (nothing to apply, and a retry cannot fix it)',
      status => {
        const result = mapStripeEvent(
          subscriptionEvent({ object: { status, current_period_end: undefined } })
        );
        expect(result).toEqual({ kind: 'ignored' });
      }
    );

    it('ignores a provider status with no meaning here (for example incomplete)', () => {
      expect(mapStripeEvent(subscriptionEvent({ object: { status: 'incomplete' } }))).toEqual({
        kind: 'ignored',
      });
    });
  });

  it('rejects a payload that is not an event at all', () => {
    expect(mapStripeEvent({ hello: 'world' })).toEqual({ kind: 'invalid' });
    expect(mapStripeEvent('text')).toEqual({ kind: 'invalid' });
    expect(mapStripeEvent(null)).toEqual({ kind: 'invalid' });
  });
});
