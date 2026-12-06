import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { status as grpcStatus, type Metadata } from '@grpc/grpc-js';
import type { ApplyBillingEventRequest } from '@adopt-dont-shop/proto';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { signStripePayload } from '../billing/stripe-signature.js';
import type { AuthClient } from '../grpc-clients/auth-client.js';
import { registerAuthenticate } from '../middleware/authenticate.js';
import { registerCsrfProtection } from '../middleware/csrf.js';
import { makeTestLogger } from '../../test/helpers/test-logger.js';
import {
  DEV_FAKE_WEBHOOK_PATH,
  STRIPE_WEBHOOK_PATH,
  registerBillingWebhookRoutes,
} from './billing-webhook.js';

const SECRET = 'whsec_test_0123456789abcdef';
const RESCUE_ID = '5b1c2d3e-0000-4000-8000-000000000001';
const NOW = new Date('2026-07-01T10:00:00.000Z');
const NOW_S = Math.floor(NOW.getTime() / 1000);

const subscriptionEvent = (overrides: Record<string, unknown> = {}) => ({
  id: 'evt_1',
  type: 'customer.subscription.updated',
  created: NOW_S,
  data: {
    object: {
      id: 'sub_1',
      status: 'active',
      current_period_end: NOW_S + 86_400 * 30,
      cancel_at_period_end: false,
      metadata: { rescue_id: RESCUE_ID, plan: 'growth' },
      ...overrides,
    },
  },
});

const signedHeaders = (body: string, secret = SECRET, t = NOW_S) => ({
  'content-type': 'application/json',
  'stripe-signature': signStripePayload(body, secret, t),
});

describe('billing webhook routes', () => {
  let app: FastifyInstance;
  let applyBillingEvent: ReturnType<typeof vi.fn>;
  const events = makeTestLogger();

  const build = async (opts: { devWebhookEnabled?: boolean; signingKey?: string } = {}) => {
    app = Fastify();
    await app.register(cookie);
    await app.register(rateLimit, { global: false });
    registerCsrfProtection(app, { logger: events.logger });
    // An auth client that must never be asked: the webhook carries no user token.
    const authClient = {
      validateToken: vi.fn().mockRejectedValue(new Error('must not be called')),
    } as unknown as AuthClient;
    await registerAuthenticate(app, { authClient, logger: events.logger });
    await registerBillingWebhookRoutes(app, {
      client: { applyBillingEvent } as never,
      logger: events.logger,
      webhookSecret: SECRET,
      principalSigningKey: opts.signingKey,
      devWebhookEnabled: opts.devWebhookEnabled ?? false,
      now: () => NOW,
    });
    await app.ready();
    return authClient;
  };

  beforeEach(() => {
    applyBillingEvent = vi.fn().mockResolvedValue({ outcome: 'applied' });
  });
  afterEach(async () => {
    await app.close();
  });

  describe(`POST ${STRIPE_WEBHOOK_PATH}`, () => {
    const post = (body: string, headers: Record<string, string>) =>
      app.inject({ method: 'POST', url: STRIPE_WEBHOOK_PATH, headers, payload: body });

    it('applies a correctly signed event without a session, a CSRF token or a user token', async () => {
      const authClient = await build();
      const body = JSON.stringify(subscriptionEvent());
      const res = await post(body, {
        ...signedHeaders(body),
        // A stray session cookie must not trigger the CSRF check on this path.
        cookie: 'ads_csrf=abc',
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ received: true, outcome: 'applied' });
      expect(applyBillingEvent).toHaveBeenCalledTimes(1);
      expect(authClient.validateToken).not.toHaveBeenCalled();
    });

    it('hands the rescue service the normalised request', async () => {
      await build();
      const body = JSON.stringify(subscriptionEvent());
      await post(body, signedHeaders(body));
      const [request] = applyBillingEvent.mock.calls[0] as [ApplyBillingEventRequest];
      expect(request).toMatchObject({
        eventId: 'evt_1',
        rescueId: RESCUE_ID,
        plan: 'growth',
        status: 'active',
      });
    });

    it('calls the rescue service as the billing system principal, never a user', async () => {
      await build({ signingKey: 'k'.repeat(40) });
      const body = JSON.stringify(subscriptionEvent());
      await post(body, signedHeaders(body));
      const metadata = applyBillingEvent.mock.calls[0]?.[1] as Metadata;
      expect(metadata.get('x-user-permissions')).toEqual(['rescue.billing.events.apply']);
      expect(metadata.get('x-user-roles')).toEqual(['']);
      expect(String(metadata.get('x-principal-token')[0])).not.toBe('');
    });

    it.each([
      ['no signature header', {}],
      ['a signature made with the wrong secret', { override: 'wrong' }],
      ['a stale timestamp', { stale: true }],
    ])('rejects %s with 400 and applies nothing', async (_name, variant) => {
      await build();
      const body = JSON.stringify(subscriptionEvent());
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if ('override' in variant) {
        Object.assign(headers, signedHeaders(body, 'whsec_wrong_0123456789abcdef'));
      }
      if ('stale' in variant) {
        Object.assign(headers, signedHeaders(body, SECRET, NOW_S - 3600));
      }
      const res = await post(body, headers);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'invalid signature' });
      expect(applyBillingEvent).not.toHaveBeenCalled();
    });

    it('rejects a body changed after signing', async () => {
      await build();
      const body = JSON.stringify(subscriptionEvent());
      const res = await post(body.replace('growth', 'professional'), signedHeaders(body));
      expect(res.statusCode).toBe(400);
      expect(applyBillingEvent).not.toHaveBeenCalled();
    });

    it('rejects a correctly signed body that is not JSON', async () => {
      await build();
      const body = 'not json';
      const res = await post(body, signedHeaders(body));
      expect(res.statusCode).toBe(400);
      expect(applyBillingEvent).not.toHaveBeenCalled();
    });

    it('answers 200 and applies nothing for an event it does not handle', async () => {
      await build();
      const body = JSON.stringify({ ...subscriptionEvent(), type: 'charge.succeeded' });
      const res = await post(body, signedHeaders(body));
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ received: true, outcome: 'ignored' });
      expect(applyBillingEvent).not.toHaveBeenCalled();
    });

    it('answers 200 for a rescue that does not exist, so the provider stops retrying', async () => {
      applyBillingEvent.mockRejectedValue(
        Object.assign(new Error('nope'), { code: grpcStatus.NOT_FOUND })
      );
      await build();
      const body = JSON.stringify(subscriptionEvent());
      const res = await post(body, signedHeaders(body));
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ received: true, outcome: 'unknown_rescue' });
    });

    it('answers 200 when the rescue service rejects the event as invalid, so it is not retried forever', async () => {
      applyBillingEvent.mockRejectedValue(
        Object.assign(new Error('bad'), { code: grpcStatus.INVALID_ARGUMENT })
      );
      await build();
      const body = JSON.stringify(subscriptionEvent());
      const res = await post(body, signedHeaders(body));
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ received: true, outcome: 'rejected' });
    });

    it('answers 500 when the rescue service fails, so the provider retries', async () => {
      applyBillingEvent.mockRejectedValue(
        Object.assign(new Error('down'), { code: grpcStatus.UNAVAILABLE })
      );
      await build();
      const body = JSON.stringify(subscriptionEvent());
      const res = await post(body, signedHeaders(body));
      expect(res.statusCode).toBe(500);
    });

    it('logs the event type and outcome but never the body or secret', async () => {
      await build();
      const body = JSON.stringify(subscriptionEvent());
      await post(body, signedHeaders(body));
      const logged = JSON.stringify(events.events);
      expect(logged).not.toContain(SECRET);
      expect(logged).not.toContain(RESCUE_ID);
    });
  });

  describe(`POST ${DEV_FAKE_WEBHOOK_PATH}`, () => {
    it('is not registered unless the dev webhook is enabled', async () => {
      await build({ devWebhookEnabled: false });
      expect(app.hasRoute({ method: 'POST', url: DEV_FAKE_WEBHOOK_PATH })).toBe(false);
      expect(app.hasRoute({ method: 'POST', url: STRIPE_WEBHOOK_PATH })).toBe(true);
    });

    it('is registered when the dev webhook is enabled', async () => {
      await build({ devWebhookEnabled: true });
      expect(app.hasRoute({ method: 'POST', url: DEV_FAKE_WEBHOOK_PATH })).toBe(true);
    });

    it('fires a signed event through the real webhook route', async () => {
      await build({ devWebhookEnabled: true });
      const res = await app.inject({
        method: 'POST',
        url: DEV_FAKE_WEBHOOK_PATH,
        payload: { rescueId: RESCUE_ID, plan: 'professional', promotionCode: 'CHARITY' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ webhookStatus: 200, outcome: 'applied' });
      const [request] = applyBillingEvent.mock.calls[0] as [ApplyBillingEventRequest];
      expect(request).toMatchObject({
        rescueId: RESCUE_ID,
        plan: 'professional',
        status: 'active',
        promotionCode: 'CHARITY',
      });
    });

    it('can simulate a failed payment, a cancellation at period end and a pending downgrade', async () => {
      await build({ devWebhookEnabled: true });
      await app.inject({
        method: 'POST',
        url: DEV_FAKE_WEBHOOK_PATH,
        payload: {
          rescueId: RESCUE_ID,
          plan: 'professional',
          status: 'past_due',
          cancelAtPeriodEnd: true,
          pendingPlan: 'growth',
        },
      });
      const [request] = applyBillingEvent.mock.calls[0] as [ApplyBillingEventRequest];
      expect(request).toMatchObject({
        status: 'past_due',
        cancelAtPeriodEnd: true,
        pendingPlan: 'growth',
      });
    });

    it('rejects a body that is not a paid plan for a rescue', async () => {
      await build({ devWebhookEnabled: true });
      const res = await app.inject({
        method: 'POST',
        url: DEV_FAKE_WEBHOOK_PATH,
        payload: { rescueId: 'nope', plan: 'free' },
      });
      expect(res.statusCode).toBe(400);
      expect(applyBillingEvent).not.toHaveBeenCalled();
    });

    it('never returns the webhook secret or the signature', async () => {
      await build({ devWebhookEnabled: true });
      const res = await app.inject({
        method: 'POST',
        url: DEV_FAKE_WEBHOOK_PATH,
        payload: { rescueId: RESCUE_ID, plan: 'growth' },
      });
      expect(res.body).not.toContain(SECRET);
      expect(res.body).not.toContain('v1=');
    });
  });
});
