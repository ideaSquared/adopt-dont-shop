// Billing status (#2364): GET /api/v1/rescues/:rescueId/billing.
//
// Registered only when BILLING_ENABLED=true (see server.ts); off, the path 404s like any unknown
// /api/* path. The rescue service checks the caller holds the rescue-scoped billing read
// permission for this rescue; this route only translates. It returns where the subscription
// stands (status, the end of the paid period, a cancel or downgrade waiting for it, and when the
// paid plan stops applying), never a provider id, price or promotion code.

import type { FastifyInstance } from 'fastify';

import type { RescueClient } from '../grpc-clients/rescue-client.js';
import { handleGrpcError } from '../middleware/grpc-error.js';
import { buildMetadata } from '../middleware/metadata.js';

export const BILLING_STATUS_PATH = '/api/v1/rescues/:rescueId/billing';

const BILLING_STATUS_RATE_LIMIT = { max: 60, timeWindow: '1 minute' } as const;

export type BillingStatusOptions = {
  client: Pick<RescueClient, 'getBillingStatus'>;
};

export async function registerBillingStatusRoutes(
  app: FastifyInstance,
  opts: BillingStatusOptions
): Promise<void> {
  const { client } = opts;

  app.get<{ Params: { rescueId: string } }>(
    BILLING_STATUS_PATH,
    {
      config: { rateLimit: BILLING_STATUS_RATE_LIMIT },
      schema: {
        tags: ['billing'],
        summary: "Where a rescue's paid subscription stands",
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' } },
          required: ['rescueId'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: {
                type: 'object',
                properties: {
                  status: { type: 'string' },
                  currentPeriodEnd: { type: ['string', 'null'] },
                  cancelAtPeriodEnd: { type: 'boolean' },
                  pendingPlan: { type: ['string', 'null'] },
                  planEndsAt: { type: ['string', 'null'] },
                },
              },
            },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.getBillingStatus(
          { rescueId: req.params.rescueId },
          buildMetadata(req)
        );
        return reply.send({
          success: true,
          data: {
            status: res.status,
            currentPeriodEnd: res.currentPeriodEnd ?? null,
            cancelAtPeriodEnd: res.cancelAtPeriodEnd,
            pendingPlan: res.pendingPlan ?? null,
            planEndsAt: res.planEndsAt ?? null,
          },
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );
}
