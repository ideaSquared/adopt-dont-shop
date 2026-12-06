// Stub checkout (#2361): POST /api/v1/rescues/:rescueId/billing/checkout-session.
//
// Registered only when BILLING_ENABLED=true (see server.ts); off, the path 404s like any unknown
// /api/* path. No payment provider is called: the rescue service checks the caller holds the
// rescue-scoped billing permission for this rescue, that the plan can be bought, and returns a
// stub session. This route only validates the shape of the request and keeps the return URLs on
// origins we run, so a checkout can never be made to send the person to a site of someone else's
// choosing.
//
// A return URL is accepted only when its scheme, host and port exactly match an entry in the
// gateway's CORS_ORIGIN list (the origins of our own apps), and it carries no username or
// password. Anything else is a 400 before the service is called.

import type { FastifyInstance } from 'fastify';

import type { RescueClient } from '../grpc-clients/rescue-client.js';
import { handleGrpcError } from '../middleware/grpc-error.js';
import { buildMetadata } from '../middleware/metadata.js';

export const CHECKOUT_SESSION_PATH = '/api/v1/rescues/:rescueId/billing/checkout-session';

// Starting a checkout is a deliberate, occasional action, so this is tight.
const CHECKOUT_RATE_LIMIT = { max: 10, timeWindow: '1 minute' } as const;

export type BillingCheckoutOptions = {
  client: Pick<RescueClient, 'createCheckoutSession'>;
  allowedOrigins: readonly string[];
};

type CheckoutBody = {
  plan: string;
  promotionCode?: string;
  successUrl: string;
  cancelUrl: string;
};

const isAllowedReturnUrl = (raw: string, allowedOrigins: readonly string[]): boolean => {
  if (!URL.canParse(raw)) {
    return false;
  }
  const url = new URL(raw);
  return url.username === '' && url.password === '' && allowedOrigins.includes(url.origin);
};

export async function registerBillingCheckoutRoutes(
  app: FastifyInstance,
  opts: BillingCheckoutOptions
): Promise<void> {
  const { client, allowedOrigins } = opts;

  app.post<{ Params: { rescueId: string }; Body: CheckoutBody }>(
    CHECKOUT_SESSION_PATH,
    {
      config: { rateLimit: CHECKOUT_RATE_LIMIT },
      schema: {
        tags: ['billing'],
        summary: 'Start a checkout for a paid plan (stub: no payment provider is called)',
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' } },
          required: ['rescueId'],
        },
        body: {
          type: 'object',
          properties: {
            plan: { type: 'string', minLength: 1, maxLength: 32 },
            promotionCode: { type: 'string', maxLength: 128 },
            successUrl: { type: 'string', minLength: 1, maxLength: 2048 },
            cancelUrl: { type: 'string', minLength: 1, maxLength: 2048 },
          },
          required: ['plan', 'successUrl', 'cancelUrl'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: {
                type: 'object',
                properties: { sessionId: { type: 'string' }, url: { type: 'string' } },
              },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const { plan, promotionCode, successUrl, cancelUrl } = req.body;
      if (!isAllowedReturnUrl(successUrl, allowedOrigins)) {
        return reply
          .code(400)
          .send({ success: false, error: 'successUrl must be a URL on one of our own sites' });
      }
      if (!isAllowedReturnUrl(cancelUrl, allowedOrigins)) {
        return reply
          .code(400)
          .send({ success: false, error: 'cancelUrl must be a URL on one of our own sites' });
      }
      try {
        const res = await client.createCheckoutSession(
          { rescueId: req.params.rescueId, plan, promotionCode, successUrl, cancelUrl },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: { sessionId: res.sessionId, url: res.url } });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );
}
