// Maps a Stripe event onto the normalised request the rescue service applies
// (#2354). Only subscription events are handled: a failed payment also arrives
// as customer.subscription.updated with status past_due, and each carries the
// full subscription state, so no call back to Stripe is needed.
//
// The rescue and plan are read from the subscription's metadata (`rescue_id`,
// `plan`, and optionally `pending_plan` and `promotion_code`), which checkout
// sets when it creates the subscription.
//
// An event this cannot act on (another type, no rescue attached, a status with
// no meaning here) is `ignored`, so the route still answers 200 and Stripe does
// not retry it for days. Only a payload that is not an event at all is `invalid`.

import { type ApplyBillingEventRequest } from '@adopt-dont-shop/proto';
import { z } from 'zod';

const HANDLED_TYPES = new Set([
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
]);

const PAID_PLANS = ['growth', 'professional'] as const;

const eventSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  created: z.number().int(),
  data: z.object({ object: z.record(z.string(), z.unknown()) }),
});

const subscriptionSchema = z.object({
  id: z.string().min(1),
  status: z.string(),
  current_period_end: z.number().int().optional(),
  cancel_at_period_end: z.boolean().optional(),
  metadata: z
    .object({
      rescue_id: z.string().uuid(),
      plan: z.enum(PAID_PLANS),
      pending_plan: z.enum(PAID_PLANS).optional(),
      promotion_code: z.string().min(1).max(64).optional(),
    })
    .passthrough(),
  items: z
    .object({
      data: z.array(z.object({ price: z.object({ unit_amount: z.number().int().nullable() }) })),
    })
    .optional(),
});

const STATUS_MAP: Record<string, ApplyBillingEventRequest['status']> = {
  active: 'active',
  trialing: 'active',
  past_due: 'past_due',
  unpaid: 'past_due',
  canceled: 'canceled',
};

export type MappedStripeEvent =
  { kind: 'apply'; request: ApplyBillingEventRequest } | { kind: 'ignored' } | { kind: 'invalid' };

const toIso = (unixSeconds: number): string => new Date(unixSeconds * 1000).toISOString();

export const mapStripeEvent = (payload: unknown): MappedStripeEvent => {
  const event = eventSchema.safeParse(payload);
  if (!event.success) {
    return { kind: 'invalid' };
  }
  if (!HANDLED_TYPES.has(event.data.type)) {
    return { kind: 'ignored' };
  }
  const subscription = subscriptionSchema.safeParse(event.data.data.object);
  if (!subscription.success) {
    return { kind: 'ignored' };
  }
  const sub = subscription.data;
  const status =
    event.data.type === 'customer.subscription.deleted' ? 'canceled' : STATUS_MAP[sub.status];
  if (status === undefined) {
    return { kind: 'ignored' };
  }
  // Every status except past_due needs the end of the paid period, and a retry cannot supply it.
  if (status !== 'past_due' && sub.current_period_end === undefined) {
    return { kind: 'ignored' };
  }
  const price = sub.items?.data[0]?.price.unit_amount;

  return {
    kind: 'apply',
    request: {
      eventId: event.data.id,
      eventType: event.data.type,
      rescueId: sub.metadata.rescue_id,
      occurredAt: toIso(event.data.created),
      providerSubscriptionId: sub.id,
      plan: sub.metadata.plan,
      status,
      cancelAtPeriodEnd: sub.cancel_at_period_end ?? false,
      startsSubscription: event.data.type === 'customer.subscription.created',
      ...(sub.current_period_end !== undefined
        ? { currentPeriodEnd: toIso(sub.current_period_end) }
        : {}),
      ...(sub.metadata.pending_plan !== undefined
        ? { pendingPlan: sub.metadata.pending_plan }
        : {}),
      ...(sub.metadata.promotion_code !== undefined
        ? { promotionCode: sub.metadata.promotion_code }
        : {}),
      ...(price !== null && price !== undefined ? { pricePence: price } : {}),
    },
  };
};
