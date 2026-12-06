// GetBillingStatus (#2364): where a rescue's paid subscription stands, for the Plan page.
//
// Read-only. The caller must hold the rescue-scoped billing read permission for this rescue (a
// rescue admin; platform-admin permissions do not stand in for it), and billing must be on. It
// reports only what the page needs: the status, the end of the paid period, whether a cancel or
// downgrade is waiting for it, and when the paid plan stops applying. The provider's ids, the
// price and the promotion code stay in the database.
//
// "When the paid plan stops applying" uses the same rule as ApplyBillingEvent (billing-plan.ts),
// so the 7-day grace period is decided in one place and the page never recomputes it.

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { RESCUE_BILLING_VIEW, type RescueId } from '@adopt-dont-shop/lib.types';
import type { GetBillingStatusRequest, GetBillingStatusResponse } from '@adopt-dont-shop/proto';

import { planExpiry } from './billing-plan.js';
import { HandlerError, type HandlerDeps } from './handlers.js';

type StatusRow = {
  status: string | null;
  current_period_end: Date | null;
  cancel_at_period_end: boolean | null;
  pending_plan: string | null;
  past_due_since: Date | null;
};

// A subscription that is ending (or has ended) has a date the plan stops applying; a healthy one
// does not.
const isEnding = (status: string, cancelAtPeriodEnd: boolean): boolean =>
  status === 'past_due' || status === 'canceled' || cancelAtPeriodEnd;

export async function getBillingStatus(
  deps: HandlerDeps,
  principal: Principal,
  req: GetBillingStatusRequest
): Promise<GetBillingStatusResponse> {
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  // The RescueId brand is applied the way the sibling handlers apply it.
  if (!requirePermission(principal, RESCUE_BILLING_VIEW, { rescueId: req.rescueId as RescueId })) {
    throw new HandlerError('PERMISSION_DENIED', `'${RESCUE_BILLING_VIEW}' required`);
  }
  if (deps.billingEnabled !== true) {
    throw new HandlerError('FAILED_PRECONDITION', 'billing is not enabled');
  }

  const { rows } = await deps.pool.query<StatusRow>(
    `SELECT s.status, s.current_period_end, s.cancel_at_period_end, s.pending_plan,
            s.past_due_since
     FROM rescue.rescues r
     LEFT JOIN rescue.billing_subscriptions s ON s.rescue_id = r.rescue_id
     WHERE r.rescue_id = $1 AND r.deleted_at IS NULL`,
    [req.rescueId]
  );
  const row = rows[0];
  if (!row) {
    throw new HandlerError('NOT_FOUND', `rescue ${req.rescueId} not found`);
  }
  if (row.status === null) {
    return { status: 'none', cancelAtPeriodEnd: false };
  }

  const cancelAtPeriodEnd = row.cancel_at_period_end === true;
  const planEndsAt = isEnding(row.status, cancelAtPeriodEnd)
    ? planExpiry(row.status, row.current_period_end, row.past_due_since)
    : null;
  return {
    status: row.status,
    cancelAtPeriodEnd,
    ...(row.current_period_end && { currentPeriodEnd: row.current_period_end.toISOString() }),
    ...(row.pending_plan && { pendingPlan: row.pending_plan }),
    ...(planEndsAt && { planEndsAt: planEndsAt.toISOString() }),
  };
}
