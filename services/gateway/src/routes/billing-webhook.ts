// Billing webhook (#2354): POST /api/v1/webhooks/stripe, plus a dev-only route
// that fires a signed fake event at it.
//
// Registered only when BILLING_ENABLED=true (see server.ts); off, both paths 404
// like any unknown /api/* path.
//
// The webhook is public and CSRF-exempt, for this path only: the caller is the
// payment provider, not a signed-in user, and the signature on the raw body is
// the credential. A request with a missing, wrong or stale signature is
// rejected before the body is even parsed as JSON. The body is read as raw bytes
// in an encapsulated scope, because the signature covers the exact bytes sent.
//
// A verified event is mapped to a normalised request and sent to the rescue
// service as a signed billing system principal, never as a user. The rescue
// service stores the event id, so a replay is harmless. Status codes are chosen
// for the provider's retry behaviour: 200 for anything it should not resend
// (applied, duplicate, ignored, unknown rescue, rejected), 400 for a bad signature or
// payload, 500 when the rescue service fails so the event is retried.
//
// Nothing from the body, the signature or the secret is logged: only the event
// type and the outcome.

import { randomUUID } from 'node:crypto';

import { Metadata, status as grpcStatus } from '@grpc/grpc-js';
import { signPrincipalToken } from '@adopt-dont-shop/service-bootstrap';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { mapStripeEvent } from '../billing/stripe-event.js';
import { signStripePayload, verifyStripeSignature } from '../billing/stripe-signature.js';
import type { RescueClient } from '../grpc-clients/rescue-client.js';
import type { ServiceLogger } from '../logger.js';

export const STRIPE_WEBHOOK_PATH = '/api/v1/webhooks/stripe';
export const DEV_FAKE_WEBHOOK_PATH = '/api/v1/dev/billing/fake-webhook';

const MAX_BODY_BYTES = 256 * 1024;
// The provider sends from a handful of addresses, so this is generous: it only
// bounds a flood from one address.
const WEBHOOK_RATE_LIMIT = { max: 300, timeWindow: '1 minute' } as const;
const SYSTEM_USER_ID = 'svc-billing-webhook';
// Must equal RESCUE_BILLING_APPLY_EVENT in @adopt-dont-shop/lib.types. The gateway does not
// depend on lib.types (see authenticate.ts and reports.ts, which also hold local literals), and
// the rescue service's billing-handlers.test.ts pins the same string on the receiving side.
const RESCUE_BILLING_APPLY_EVENT = 'rescue.billing.events.apply';
const FAKE_PERIOD_DAYS = 30;

export type BillingWebhookOptions = {
  client: Pick<RescueClient, 'applyBillingEvent'>;
  logger: ServiceLogger;
  webhookSecret: string;
  principalSigningKey?: string | undefined;
  // Mounts the dev-only fake-webhook route. The config only allows this with an
  // explicit BILLING_DEV_WEBHOOK=true and NODE_ENV of development or test.
  devWebhookEnabled: boolean;
  now?: () => Date;
};

// The rescue service gates ApplyBillingEvent on a permission no user role holds.
// Only this route stamps it, signed when a principal signing key is configured.
const systemMetadata = (req: FastifyRequest, signingKey: string | undefined): Metadata => {
  const m = new Metadata();
  m.set('x-user-id', SYSTEM_USER_ID);
  m.set('x-user-roles', '');
  m.set('x-user-permissions', RESCUE_BILLING_APPLY_EVENT);
  if (typeof req.requestId === 'string' && req.requestId.length > 0) {
    m.set('x-request-id', req.requestId);
  }
  if (signingKey) {
    m.set(
      'x-principal-token',
      signPrincipalToken(
        { userId: SYSTEM_USER_ID, roles: [], permissions: [RESCUE_BILLING_APPLY_EVENT] },
        signingKey
      )
    );
  }
  return m;
};

const hasGrpcCode = (err: unknown, code: grpcStatus): boolean =>
  err !== null && typeof err === 'object' && (err as { code?: unknown }).code === code;

const paidPlan = z.enum(['growth', 'professional']);

const fakeWebhookBody = z.object({
  rescueId: z.string().uuid(),
  plan: paidPlan,
  type: z
    .enum([
      'customer.subscription.created',
      'customer.subscription.updated',
      'customer.subscription.deleted',
    ])
    .default('customer.subscription.updated'),
  status: z.enum(['active', 'trialing', 'past_due', 'unpaid', 'canceled']).default('active'),
  currentPeriodEnd: z.string().datetime().optional(),
  cancelAtPeriodEnd: z.boolean().default(false),
  pendingPlan: paidPlan.optional(),
  promotionCode: z.string().min(1).max(64).optional(),
  pricePence: z.number().int().min(0).optional(),
  eventId: z.string().min(1).max(100).optional(),
});

export const registerBillingWebhookRoutes = async (
  app: FastifyInstance,
  opts: BillingWebhookOptions
): Promise<void> => {
  const { client, logger, webhookSecret, principalSigningKey, devWebhookEnabled } = opts;
  const now = opts.now ?? (() => new Date());

  // Encapsulated so the raw-body parser applies to this route only. Any other
  // content type gets Fastify's 415.
  await app.register(async scoped => {
    scoped.removeAllContentTypeParsers();
    scoped.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer', bodyLimit: MAX_BODY_BYTES },
      (_req, body, done) => done(null, body)
    );

    scoped.post(
      STRIPE_WEBHOOK_PATH,
      {
        config: { public: true, csrfExempt: true, rateLimit: WEBHOOK_RATE_LIMIT },
        bodyLimit: MAX_BODY_BYTES,
        schema: { tags: ['billing'], summary: 'Receive a billing provider webhook' },
      },
      async (req, reply) => {
        const raw = req.body as Buffer;
        const header = req.headers['stripe-signature'];
        const signed = verifyStripeSignature({
          payload: raw,
          header: typeof header === 'string' ? header : undefined,
          secret: webhookSecret,
          now: now(),
        });
        if (!signed) {
          logger.warn('billing webhook signature rejected');
          return reply.code(400).send({ error: 'invalid signature' });
        }

        let payload: unknown;
        try {
          payload = JSON.parse(raw.toString('utf8'));
        } catch {
          return reply.code(400).send({ error: 'invalid payload' });
        }

        const mapped = mapStripeEvent(payload);
        if (mapped.kind === 'invalid') {
          return reply.code(400).send({ error: 'invalid payload' });
        }
        if (mapped.kind === 'ignored') {
          logger.info('billing webhook event ignored');
          return reply.send({ received: true, outcome: 'ignored' });
        }

        try {
          const res = await client.applyBillingEvent(
            mapped.request,
            systemMetadata(req, principalSigningKey)
          );
          logger.info('billing webhook event applied', {
            eventType: mapped.request.eventType,
            outcome: res.outcome,
          });
          return reply.send({ received: true, outcome: res.outcome });
        } catch (err) {
          if (hasGrpcCode(err, grpcStatus.NOT_FOUND)) {
            logger.warn('billing webhook event for unknown rescue', {
              eventType: mapped.request.eventType,
            });
            return reply.send({ received: true, outcome: 'unknown_rescue' });
          }
          // The rescue service refused the event itself. Resending the same bytes cannot
          // change that, so answer 200 rather than have the provider retry for days.
          if (hasGrpcCode(err, grpcStatus.INVALID_ARGUMENT)) {
            logger.warn('billing webhook event rejected', { eventType: mapped.request.eventType });
            return reply.send({ received: true, outcome: 'rejected' });
          }
          logger.error(
            'billing webhook apply failed',
            { eventType: mapped.request.eventType },
            err
          );
          return reply.code(500).send({ error: 'internal_error' });
        }
      }
    );
  });

  if (!devWebhookEnabled) {
    return;
  }

  // Dev and CI only. Builds a Stripe-shaped subscription event for the given
  // rescue, signs it with the real webhook secret and posts it to the real
  // webhook route, so the whole path (signature, mapping, rescue service) runs.
  // Never returns the secret or the signature.
  app.post(
    DEV_FAKE_WEBHOOK_PATH,
    {
      config: { public: true, csrfExempt: true, rateLimit: WEBHOOK_RATE_LIMIT },
      schema: { tags: ['billing'], summary: 'Fire a signed fake billing webhook (dev only)' },
    },
    async (req, reply) => {
      const parsed = fakeWebhookBody.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'invalid body' });
      }
      const b = parsed.data;
      const current = now();
      const createdSeconds = Math.floor(current.getTime() / 1000);
      const periodEnd = b.currentPeriodEnd
        ? Math.floor(new Date(b.currentPeriodEnd).getTime() / 1000)
        : createdSeconds + FAKE_PERIOD_DAYS * 86_400;

      const payload = JSON.stringify({
        id: b.eventId ?? `evt_dev_${randomUUID()}`,
        type: b.type,
        created: createdSeconds,
        data: {
          object: {
            id: `sub_dev_${b.rescueId}`,
            status: b.status,
            current_period_end: periodEnd,
            cancel_at_period_end: b.cancelAtPeriodEnd,
            metadata: {
              rescue_id: b.rescueId,
              plan: b.plan,
              ...(b.pendingPlan ? { pending_plan: b.pendingPlan } : {}),
              ...(b.promotionCode ? { promotion_code: b.promotionCode } : {}),
            },
            ...(b.pricePence !== undefined
              ? { items: { data: [{ price: { unit_amount: b.pricePence } }] } }
              : {}),
          },
        },
      });

      const res = await app.inject({
        method: 'POST',
        url: STRIPE_WEBHOOK_PATH,
        headers: {
          'content-type': 'application/json',
          'stripe-signature': signStripePayload(payload, webhookSecret, createdSeconds),
        },
        payload,
      });
      const body = res.json<{ outcome?: string; error?: string }>();
      return reply.send({ webhookStatus: res.statusCode, ...body });
    }
  );
};
