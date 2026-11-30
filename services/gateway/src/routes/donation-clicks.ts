// Donate-link click counting (ADS-1469).
//
//   POST /api/v1/rescues/:rescueId/donation-clicks   public, anonymous
//   GET  /api/v1/analytics/donation-clicks           rescue Analytics page
//
// The POST is called fire-and-forget by the client app when a visitor clicks
// "Donate to this rescue". It accepts a rescue UUID and one of two fixed
// source values and nothing else (no free text), answers 204 with no body, and
// answers the same for a rescue that does not exist or has no donation link:
// the service decides whether to count, so the response never reveals which
// rescues exist.
//
// Abuse protection is the gateway's existing mechanism, as on the other public
// writes (rescue register, consent): a per-IP rate limit at the edge, and the
// standard CSRF double-submit check, which the client's apiService satisfies
// automatically. The IP is used for the limit only; it is not stored or sent
// in the request message, and the service keeps no per-click record.
//
// The GET is permission-checked in the rescue service handler, scoped to the
// caller's own rescue by the principal, like the other analytics routes.

import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { RescueV1 } from '@adopt-dont-shop/proto';

import type { RescueClient } from '../grpc-clients/rescue-client.js';
import { handleGrpcError } from '../middleware/grpc-error.js';
import { buildMetadata } from '../middleware/metadata.js';

export type DonationClickRoutesOptions = {
  client: RescueClient;
};

// Per source IP. A visitor clicks a donate link a handful of times at most.
const RL_CLICK = { max: 20, timeWindow: '1 minute' } as const;
const RL_READ = { max: 120, timeWindow: '1 minute' } as const;

const SOURCE_TO_PROTO = {
  rescue_profile: RescueV1.DonationClickSource.DONATION_CLICK_SOURCE_RESCUE_PROFILE,
  pet_page: RescueV1.DonationClickSource.DONATION_CLICK_SOURCE_PET_PAGE,
} as const;

const clickParamsSchema = z.object({ rescueId: z.string().uuid() });
const clickBodySchema = z.object({ source: z.enum(['rescue_profile', 'pet_page']) }).strict();
const rangeQuerySchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const registerDonationClickRoutes = async (
  app: FastifyInstance,
  opts: DonationClickRoutesOptions
): Promise<void> => {
  const { client } = opts;
  await app.register(rateLimit, { global: false });

  app.post(
    '/api/v1/rescues/:rescueId/donation-clicks',
    {
      config: { public: true, rateLimit: RL_CLICK },
      schema: {
        tags: ['rescues'],
        summary: 'Count a visitor click on a rescue donate link (public, aggregate only)',
      },
    },
    async (req, reply) => {
      const params = clickParamsSchema.safeParse(req.params);
      const body = clickBodySchema.safeParse(req.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({ error: 'invalid request' });
      }
      try {
        await client.recordDonationClick(
          { rescueId: params.data.rescueId, source: SOURCE_TO_PROTO[body.data.source] },
          buildMetadata(req)
        );
        return reply.code(204).send();
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get(
    '/api/v1/analytics/donation-clicks',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['analytics'],
        summary: 'Donate link click counts for the rescue Analytics page',
        querystring: {
          type: 'object',
          properties: { startDate: { type: 'string' }, endDate: { type: 'string' } },
        },
      },
    },
    async (req, reply) => {
      const query = rangeQuerySchema.safeParse(req.query);
      if (!query.success) {
        return reply
          .code(400)
          .send({ success: false, error: 'startDate and endDate are required (YYYY-MM-DD)' });
      }
      try {
        const res = await client.getDonationClickCounts(query.data, buildMetadata(req));
        return reply.send({
          success: true,
          data: {
            donationLinkSet: res.donationLinkSet,
            total: res.total,
            rescueProfile: res.rescueProfile,
            petPage: res.petPage,
          },
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );
};
