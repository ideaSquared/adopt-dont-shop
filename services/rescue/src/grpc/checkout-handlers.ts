// CreateCheckoutSession (#2361): the STUB half of starting a paid plan.
//
// No payment provider is called. The handler checks the caller holds the rescue-scoped billing
// permission for this rescue (a rescue admin, never a platform-admin permission), that billing is
// switched on, and that the plan can be bought. It then returns a stub session whose URL is the
// success URL with the session id added, and records the request (who, which plan, any promotion
// code) in the audit trail. Nothing about the rescue or its plan changes: the plan only moves
// when a billing event arrives (billing-handlers.ts).
//
// A plan can be bought only when it is published and has a price. Every paid plan is published
// with no price today, so every checkout is refused with FAILED_PRECONDITION until prices are set
// in a later change. There is no free trial.
//
// The promotion code is accepted and recorded here; the payment provider applies it once it is
// wired in. It is a discount code, not a secret, so it goes in the audit details as given.

import { randomUUID } from 'node:crypto';

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import {
  PLAN_CATALOGUE,
  RESCUE_BILLING_MANAGE,
  type PlanCatalogueEntry,
  type RescueId,
} from '@adopt-dont-shop/lib.types';
import type {
  CreateCheckoutSessionRequest,
  CreateCheckoutSessionResponse,
} from '@adopt-dont-shop/proto';

import { rescueActionTaken } from './audit.js';
import { HandlerError, type HandlerDeps } from './handlers.js';

const PAID_PLANS = new Set(['growth', 'professional']);
const PROMOTION_CODE = /^[A-Za-z0-9_-]{1,64}$/;

const parseReturnUrl = (raw: string, field: string): URL => {
  const url = URL.canParse(raw) ? new URL(raw) : undefined;
  if (url === undefined || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
    throw new HandlerError('INVALID_ARGUMENT', `${field} must be an http or https URL`);
  }
  return url;
};

const parsePromotionCode = (raw: string | undefined): string | null => {
  const code = raw?.trim() ?? '';
  if (code === '') {
    return null;
  }
  if (!PROMOTION_CODE.test(code)) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      'promotion_code may only contain letters, numbers, - and _ (up to 64 characters)'
    );
  }
  return code;
};

const isPurchasable = (entry: PlanCatalogueEntry | undefined): boolean =>
  entry !== undefined && entry.status === 'published' && entry.pricing !== null;

export async function createCheckoutSession(
  deps: HandlerDeps,
  principal: Principal,
  req: CreateCheckoutSessionRequest
): Promise<CreateCheckoutSessionResponse> {
  // The RescueId brand is applied the way the sibling handlers apply it (application-question-handlers.ts).
  if (
    !requirePermission(principal, RESCUE_BILLING_MANAGE, { rescueId: req.rescueId as RescueId })
  ) {
    throw new HandlerError('PERMISSION_DENIED', `'${RESCUE_BILLING_MANAGE}' required`);
  }
  if (deps.billingEnabled !== true) {
    throw new HandlerError('FAILED_PRECONDITION', 'billing is not enabled');
  }
  if (!PAID_PLANS.has(req.plan) && req.plan !== 'free') {
    throw new HandlerError('INVALID_ARGUMENT', `plan must be one of ${[...PAID_PLANS].join(', ')}`);
  }
  const catalogue = deps.planCatalogue ?? PLAN_CATALOGUE;
  if (!PAID_PLANS.has(req.plan) || !isPurchasable(catalogue.find(e => e.planKey === req.plan))) {
    throw new HandlerError('FAILED_PRECONDITION', `the ${req.plan} plan cannot be bought yet`);
  }
  const promotionCode = parsePromotionCode(req.promotionCode);
  const successUrl = parseReturnUrl(req.successUrl, 'success_url');
  parseReturnUrl(req.cancelUrl, 'cancel_url');

  const sessionId = `cs_stub_${randomUUID()}`;
  successUrl.searchParams.set('checkout_session', sessionId);

  await withTransaction(deps, async ({ client, publish }) => {
    const rescue = await client.query(
      `SELECT rescue_id FROM rescue.rescues WHERE rescue_id = $1 AND deleted_at IS NULL`,
      [req.rescueId]
    );
    if (rescue.rows.length === 0) {
      throw new HandlerError('NOT_FOUND', `rescue ${req.rescueId} not found`);
    }
    publish(
      rescueActionTaken(`billing.checkout.${sessionId}`, {
        aggregateType: 'rescue',
        aggregateId: req.rescueId,
        action: 'create',
        actorUserId: principal.userId,
        details: {
          setting: 'checkout',
          source: 'billing',
          stub: true,
          sessionId,
          plan: req.plan,
          promotionCode,
        },
      })
    );
  });

  return { sessionId, url: successUrl.toString() };
}
