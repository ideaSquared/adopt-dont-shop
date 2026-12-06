// ApplyBillingEvent: applies one normalised billing event to a rescue's
// subscription and plan (#2354).
//
// Called only by the gateway's webhook route, with a signed system principal
// that holds RESCUE_BILLING_APPLY_EVENT. The gateway has already verified the
// provider's signature and mapped the payload onto ApplyBillingEventRequest, so
// this works from the state the request carries, not the provider's event names.
//
// Everything happens in one transaction: the event id is stored first (a replay
// is a no-op), the rescue and its subscription row are locked, the new state is
// written, and the plan change plus its audit event are published (so they fire
// only on commit).
//
// Owner rules:
//   - an admin override wins: while rescues.plan_override is set (updateRescuePlan
//     sets it on every manual change) the subscription is still recorded but the
//     plan is left alone;
//   - cancelling or downgrading takes effect at period end: the paid plan stays
//     until plan_expires_at, after which the existing lazy expiry reads it as
//     free. Nothing is deleted;
//   - a failed payment starts a 7-day grace period; after that the plan expires.
//
// Late events: an event older than the last one applied is ignored. The
// subscription row's updated_at holds the provider time of the last applied
// event. An event at the same instant applies (providers stamp whole seconds).
// Events from a subscription other than the stored one are ignored too ('superseded')
// unless it is being created or the stored one is canceled: an old subscription ending, or
// running out its cancel-at-period-end, must not displace the current one.

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import { RESCUE_BILLING_APPLY_EVENT } from '@adopt-dont-shop/lib.types';
import type { ApplyBillingEventRequest, ApplyBillingEventResponse } from '@adopt-dont-shop/proto';

import { rescueActionTaken } from './audit.js';
import { HandlerError, type HandlerDeps } from './handlers.js';

const PAID_PLANS = new Set(['growth', 'professional']);
const STATUSES = new Set(['active', 'past_due', 'canceled']);
const GRACE_PERIOD_MS = 7 * 24 * 60 * 60 * 1000;

type RescueBillingRow = {
  plan: string;
  plan_expires_at: Date | null;
  plan_override: boolean;
};

type SubscriptionRow = {
  provider_subscription_id: string;
  status: string;
  past_due_since: Date | null;
  updated_at: Date;
  promotion_code: string | null;
  current_period_end: Date | null;
};

const parseDate = (raw: string, field: string): Date => {
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    throw new HandlerError('INVALID_ARGUMENT', `${field} must be an ISO-8601 time`);
  }
  return date;
};

const validate = (req: ApplyBillingEventRequest) => {
  if (!req.eventId) {
    throw new HandlerError('INVALID_ARGUMENT', 'event_id is required');
  }
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  if (!PAID_PLANS.has(req.plan)) {
    throw new HandlerError('INVALID_ARGUMENT', `plan must be one of ${[...PAID_PLANS].join(', ')}`);
  }
  if (!STATUSES.has(req.status)) {
    throw new HandlerError('INVALID_ARGUMENT', `status must be one of ${[...STATUSES].join(', ')}`);
  }
  if (req.pendingPlan !== undefined && !PAID_PLANS.has(req.pendingPlan)) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `pending_plan must be one of ${[...PAID_PLANS].join(', ')}`
    );
  }
  if (req.pricePence !== undefined && req.pricePence < 0) {
    throw new HandlerError('INVALID_ARGUMENT', 'price_pence must not be negative');
  }
  const occurredAt = parseDate(req.occurredAt, 'occurred_at');
  if (req.currentPeriodEnd === undefined && req.status !== 'past_due') {
    throw new HandlerError('INVALID_ARGUMENT', 'current_period_end is required');
  }
  const currentPeriodEnd =
    req.currentPeriodEnd === undefined
      ? null
      : parseDate(req.currentPeriodEnd, 'current_period_end');
  return { occurredAt, currentPeriodEnd };
};

// When the paid plan stops applying. A failed payment gets the grace period
// from the first failure (or the paid period's end if that is later).
const planExpiry = (
  status: string,
  currentPeriodEnd: Date | null,
  pastDueSince: Date | null
): Date | null => {
  if (status !== 'past_due' || pastDueSince === null) {
    return currentPeriodEnd;
  }
  const graceEnd = new Date(pastDueSince.getTime() + GRACE_PERIOD_MS);
  return currentPeriodEnd !== null && currentPeriodEnd > graceEnd ? currentPeriodEnd : graceEnd;
};

const sameInstant = (a: Date | null, b: Date | null): boolean => a?.getTime() === b?.getTime();

export async function applyBillingEvent(
  deps: HandlerDeps,
  principal: Principal,
  req: ApplyBillingEventRequest
): Promise<ApplyBillingEventResponse> {
  if (!requirePermission(principal, RESCUE_BILLING_APPLY_EVENT)) {
    throw new HandlerError('PERMISSION_DENIED', `'${RESCUE_BILLING_APPLY_EVENT}' required`);
  }
  const { occurredAt, currentPeriodEnd } = validate(req);

  return withTransaction(deps, async ({ client, publish }) => {
    const stored = await client.query(
      `INSERT INTO rescue.billing_events (event_id, event_type, rescue_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
      [req.eventId, req.eventType, req.rescueId]
    );
    if (stored.rowCount === 0) {
      return { outcome: 'duplicate' };
    }

    const rescueRes = await client.query<RescueBillingRow>(
      `SELECT plan, plan_expires_at, plan_override FROM rescue.rescues
       WHERE rescue_id = $1 FOR UPDATE`,
      [req.rescueId]
    );
    const rescue = rescueRes.rows[0];
    if (!rescue) {
      throw new HandlerError('NOT_FOUND', `rescue ${req.rescueId} not found`);
    }

    const subRes = await client.query<SubscriptionRow>(
      `SELECT provider_subscription_id, status, past_due_since, updated_at, promotion_code,
              current_period_end
       FROM rescue.billing_subscriptions WHERE rescue_id = $1 FOR UPDATE`,
      [req.rescueId]
    );
    const existing = subRes.rows[0];
    if (existing && occurredAt < existing.updated_at) {
      return { outcome: 'stale' };
    }
    // A subscription other than the stored one must not displace it, or an old subscription
    // running out its cancel-at-period-end would replace the paying one, and its later deletion
    // would then apply as "the stored one". A different subscription takes over only when the
    // stored one is already canceled, or when this event creates it (a new subscription can
    // legitimately start before the old one's end event arrives). Every event carries the full
    // subscription state, so a new subscription whose earlier events were ignored here is
    // restored by its creation event.
    if (
      existing &&
      existing.provider_subscription_id !== req.providerSubscriptionId &&
      existing.status !== 'canceled' &&
      !req.startsSubscription
    ) {
      return { outcome: 'superseded' };
    }

    const periodEnd = currentPeriodEnd ?? existing?.current_period_end ?? null;
    const pastDueSince =
      req.status === 'past_due' ? (existing?.past_due_since ?? occurredAt) : null;

    await client.query(
      `INSERT INTO rescue.billing_subscriptions (
         rescue_id, provider_subscription_id, plan, status, price_pence,
         current_period_end, cancel_at_period_end, pending_plan, past_due_since,
         promotion_code, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (rescue_id) DO UPDATE SET
         provider_subscription_id = EXCLUDED.provider_subscription_id,
         plan = EXCLUDED.plan,
         status = EXCLUDED.status,
         price_pence = EXCLUDED.price_pence,
         current_period_end = EXCLUDED.current_period_end,
         cancel_at_period_end = EXCLUDED.cancel_at_period_end,
         pending_plan = EXCLUDED.pending_plan,
         past_due_since = EXCLUDED.past_due_since,
         promotion_code = EXCLUDED.promotion_code,
         updated_at = EXCLUDED.updated_at`,
      [
        req.rescueId,
        req.providerSubscriptionId,
        req.plan,
        req.status,
        req.pricePence ?? null,
        periodEnd,
        req.cancelAtPeriodEnd,
        req.pendingPlan ?? null,
        pastDueSince,
        req.promotionCode ?? existing?.promotion_code ?? null,
        occurredAt,
      ]
    );

    if (rescue.plan_override) {
      return { outcome: 'override' };
    }

    const planExpiresAt = planExpiry(req.status, periodEnd, pastDueSince);
    const changed = rescue.plan !== req.plan || !sameInstant(rescue.plan_expires_at, planExpiresAt);
    if (!changed) {
      return { outcome: 'applied' };
    }

    await client.query(
      `UPDATE rescue.rescues
         SET plan = $1, plan_expires_at = $2, updated_at = now(), version = version + 1
       WHERE rescue_id = $3`,
      [req.plan, planExpiresAt, req.rescueId]
    );

    publish({
      type: 'rescue.planUpdated',
      id: `rescue.planUpdated.${req.rescueId}:${req.eventId}`,
      payload: {
        rescueId: req.rescueId,
        fromPlan: rescue.plan,
        toPlan: req.plan,
        source: 'billing',
      },
    });
    // No actor: a billing event is a system action, so the audit insert stores NULL.
    publish(
      rescueActionTaken(`billing.${req.eventId}`, {
        aggregateType: 'rescue',
        aggregateId: req.rescueId,
        action: 'update',
        details: {
          setting: 'plan',
          source: 'billing',
          eventType: req.eventType,
          billingStatus: req.status,
          fromPlan: rescue.plan,
          toPlan: req.plan,
          planExpiresAt: planExpiresAt?.toISOString() ?? null,
        },
      })
    );
    return { outcome: 'applied' };
  });
}
