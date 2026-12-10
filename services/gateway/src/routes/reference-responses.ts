// REST → gRPC translation for the public referee response (issue #1936, step 2 of #1754).
//
//   GET  /api/v1/reference-responses/:token → GetReferenceRequest      (is the link still good?)
//   POST /api/v1/reference-responses/:token → SubmitReferenceResponse  (record the answers, once)
//
// The referee has no account. The token in the path IS the credential, so:
//   - both routes are `public: true`: no session is read, and none is created (no cookie is set);
//   - POST is `csrfExempt`. The double-submit check protects requests that carry ambient browser
//     credentials, and these carry none: a forged cross-site request would still need the
//     secret token, and enforcing the check would only reject a referee who happens to hold a
//     stale csrf cookie. The decision is pinned by reference-responses.test.ts;
//   - each route has a strict per-IP cap, and every request also counts against a per-token cap
//     (keyed on a hash of the token, so the limiter never holds the raw value);
//   - the body is bounded (route bodyLimit + the shared Zod schema's field limits);
//   - the token is never logged: errors are logged by pattern only (see server.ts), and the
//     Sentry/log URL redaction in @adopt-dont-shop/observability drops this path segment.
//
// No business logic and no authorisation here: validity, expiry and once-only live in the
// applications service. A token that cannot be answered is reported under a stable `error` code:
//   404 reference_request_invalid · 410 reference_request_expired · 410 reference_request_already_used

import { createHash } from 'node:crypto';

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { ReferenceResponseSchema } from '@adopt-dont-shop/lib.validation';

import type { ApplicationsClient } from '../grpc-clients/applications-client.js';
import { handleGrpcError } from '../middleware/grpc-error.js';
import { buildMetadata } from '../middleware/metadata.js';

import type { EmailRateLimiter } from './email-rate-limiter.js';
import { requestSchema } from './route-schema.js';

export type ReferenceResponsesRoutesOptions = {
  client: ApplicationsClient;
  // Per-token cap, layered on the per-IP caps below so a token guessed at from rotating IPs is
  // still throttled. Optional so tests that don't wire it keep the per-IP-only behaviour.
  tokenRateLimiter?: EmailRateLimiter;
};

const RL_READ = { max: 30, timeWindow: '1 minute' } as const;
const RL_WRITE = { max: 10, timeWindow: '1 minute' } as const;

// A few KB: the longest legitimate body is the 2000-character concerns note.
const BODY_LIMIT_BYTES = 16 * 1024;

type TokenParams = { Params: { token: string } };

// Only bounded here: a wrong-shaped token is the service's to report as invalid (404), the same
// as an unknown one, rather than a 400 that tells a guesser the shape.
const TokenParamsSchema = z.object({ token: z.string().min(1).max(100) });
const TOKEN_PARAMS = requestSchema(TokenParamsSchema);
const ANSWER_BODY = requestSchema(ReferenceResponseSchema);

// The service reports why a token cannot be answered in the gRPC status message. Used and
// expired links are "gone" rather than "not found", so the form can tell them apart.
const REFERENCE_ERROR_STATUS: ReadonlyMap<string, number> = new Map([
  ['reference_request_invalid', 404],
  ['reference_request_expired', 410],
  ['reference_request_already_used', 410],
]);

const grpcDetails = (err: unknown): unknown =>
  typeof err === 'object' && err !== null && 'details' in err ? err.details : undefined;

const sendError = (err: unknown, reply: FastifyReply): FastifyReply => {
  const details = grpcDetails(err);
  const httpStatus = typeof details === 'string' ? REFERENCE_ERROR_STATUS.get(details) : undefined;
  return httpStatus === undefined
    ? handleGrpcError(err, reply)
    : reply.code(httpStatus).send({ error: details });
};

// Fastify's ajv strips unknown body properties rather than rejecting them, which would let
// extra fields through silently. Reject them before validation so the answer stays exactly the
// five approved fields.
const ANSWER_FIELDS: ReadonlySet<string> = new Set(Object.keys(ReferenceResponseSchema.shape));

const rejectUnknownFields = async (req: FastifyRequest, reply: FastifyReply) => {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null) {
    return undefined;
  }
  const unknown = Object.keys(body).filter(key => !ANSWER_FIELDS.has(key));
  return unknown.length === 0
    ? undefined
    : reply.code(400).send({ error: `unknown fields: ${unknown.join(', ')}` });
};

const hashForLimiter = (token: string): string => createHash('sha256').update(token).digest('hex');

export function registerReferenceResponsesRoutes(
  app: FastifyInstance,
  opts: ReferenceResponsesRoutesOptions
): void {
  const { client, tokenRateLimiter } = opts;

  const tokenRateLimit = tokenRateLimiter
    ? async (req: FastifyRequest<TokenParams>, reply: FastifyReply) => {
        const allowed = await tokenRateLimiter.consume(hashForLimiter(req.params.token));
        if (!allowed) {
          return reply.code(429).send({ error: 'rate_limited' });
        }
        return undefined;
      }
    : undefined;

  app.get<TokenParams>(
    '/api/v1/reference-responses/:token',
    {
      config: { public: true, rateLimit: RL_READ },
      preHandler: tokenRateLimit,
      schema: {
        tags: ['reference-responses'],
        summary: 'Check that a reference request link can still be answered',
        security: [],
        params: TOKEN_PARAMS,
      },
    },
    async (req, reply) => {
      try {
        const res = await client.getReferenceRequest(
          { token: req.params.token },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: { expiresAt: res.expiresAt } });
      } catch (err) {
        return sendError(err, reply);
      }
    }
  );

  app.post<TokenParams & { Body: z.infer<typeof ReferenceResponseSchema> }>(
    '/api/v1/reference-responses/:token',
    {
      config: { public: true, csrfExempt: true, rateLimit: RL_WRITE },
      bodyLimit: BODY_LIMIT_BYTES,
      preValidation: rejectUnknownFields,
      preHandler: tokenRateLimit,
      schema: {
        tags: ['reference-responses'],
        summary: 'Answer a reference request (once)',
        security: [],
        params: TOKEN_PARAMS,
        body: ANSWER_BODY,
      },
    },
    async (req, reply) => {
      try {
        const res = await client.submitReferenceResponse(
          {
            token: req.params.token,
            knownForMonths: req.body.knownForMonths,
            relationship: req.body.relationship,
            suitabilityRating: req.body.suitabilityRating,
            concerns: req.body.concerns,
            consentToContact: req.body.consentToContact,
          },
          buildMetadata(req)
        );
        return reply.code(201).send({ success: true, data: { respondedAt: res.respondedAt } });
      } catch (err) {
        return sendError(err, reply);
      }
    }
  );
}
