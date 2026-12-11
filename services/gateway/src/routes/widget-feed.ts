// Public widget feed for a rescue's own website:
//
//   GET /api/v1/public/rescues/:rescueId/widget-pets
//
// A third-party page loads this with a script, so it is the one gateway route that
//   - answers `Access-Control-Allow-Origin: *` with no credentials (every other route keeps the
//     credentialed allow-list in server.ts, which this handler overrides for itself only);
//   - is cached for 60 s in the browser and 5 min in a shared cache, with an ETag so a revalidation
//     is a 304.
//
// Only a verified rescue that opted in is served. The rescue service answers one NOT_FOUND for
// unknown, malformed, deleted, unverified and not-enabled rescues, so the 404 is identical for
// all of them. The pets are the rescue's available, non-archived pets, reduced to a fixed
// whitelist. The route forwards no caller identity (fresh metadata carrying only a request id),
// ignores `x-client-location`, and sets no cookie.

import { createHash } from 'node:crypto';

import { Metadata } from '@grpc/grpc-js';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { PetsV1, type EmbedTheme, type Pet } from '@adopt-dont-shop/proto';

import type { PetsClient } from '../grpc-clients/pets-client.js';
import type { RescueClient } from '../grpc-clients/rescue-client.js';
import { handleGrpcError } from '../middleware/grpc-error.js';

import { isSafeImageUrl } from './image-url.js';
import { petToView } from './pets-view.js';

export type WidgetFeedRoutesOptions = {
  client: RescueClient;
  petsClient: PetsClient;
  // Origin of the client app, for the `link` of each card. Unset: the link is the bare path.
  clientBaseUrl?: string;
  // Origin that serves `/uploads/...` images. Unset: a relative image path is left relative.
  assetBaseUrl?: string;
};

// Per source IP: each visitor to a rescue's site has their own address, and the response is cached.
const RL_FEED = { max: 60, timeWindow: '1 minute' } as const;
const CACHE_CONTROL = 'public, max-age=60, s-maxage=300';
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 24;

const trimSlash = (url: string): string => url.replace(/\/+$/, '');

const parseLimit = (raw: unknown): number => {
  const n = typeof raw === 'string' ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_LIMIT) : DEFAULT_LIMIT;
};

const toThemeView = (theme: EmbedTheme | undefined) =>
  theme ? { primary: theme.primary, background: theme.background, text: theme.text } : null;

const absolutise = (url: string, base: string | undefined): string =>
  base && url.startsWith('/') ? `${trimSlash(base)}${url}` : url;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const firstImageUrl = (view: Record<string, unknown>, assetBase: string | undefined) => {
  const first: unknown = Array.isArray(view.images) ? view.images[0] : undefined;
  const url = isRecord(first) ? first.url : undefined;
  return typeof url === 'string' && url !== '' && isSafeImageUrl(url)
    ? absolutise(url, assetBase)
    : null;
};

const toCard = (
  pet: Pet,
  opts: Pick<WidgetFeedRoutesOptions, 'clientBaseUrl' | 'assetBaseUrl'>
) => {
  const view = petToView(pet);
  return {
    id: pet.petId,
    name: pet.name,
    type: view.type ?? null,
    breed: typeof view.breed === 'string' ? view.breed : null,
    age: {
      group: view.age_group ?? null,
      years: pet.ageYears ?? null,
      months: pet.ageMonths ?? null,
    },
    size: view.size ?? null,
    description: pet.shortDescription ?? null,
    imageUrl: firstImageUrl(view, opts.assetBaseUrl),
    link: `${opts.clientBaseUrl ? trimSlash(opts.clientBaseUrl) : ''}/pets/${pet.petId}`,
  };
};

// Open CORS for every response from this route, errors and rate-limit 429s included (those are
// sent before the handler runs, so a handler-side header would miss them). @fastify/cors has
// already stamped the credentialed allow-list (and `Vary: Origin`) by the time this runs; undo that,
// since the body is the same for every origin.
const openCors = async (_req: FastifyRequest, reply: FastifyReply, payload: unknown) => {
  reply.header('access-control-allow-origin', '*');
  reply.removeHeader('access-control-allow-credentials');
  reply.removeHeader('vary');
  reply.header('cross-origin-resource-policy', 'cross-origin');
  return payload;
};

const etagOf = (body: string): string =>
  `"${createHash('sha256').update(body).digest('base64url').slice(0, 27)}"`;

const matchesEtag = (header: string | undefined, etag: string): boolean =>
  header !== undefined &&
  header
    .split(',')
    .map(tag => tag.trim().replace(/^W\//, ''))
    .some(tag => tag === etag || tag === '*');

// Fresh metadata: nothing from the caller is forwarded, so the services see an anonymous visitor.
const anonymousMetadata = (req: FastifyRequest): Metadata => {
  const md = new Metadata();
  if (typeof req.requestId === 'string' && req.requestId.length > 0) {
    md.set('x-request-id', req.requestId);
  }
  return md;
};

export const registerWidgetFeedRoutes = async (
  app: FastifyInstance,
  opts: WidgetFeedRoutesOptions
): Promise<void> => {
  const { client, petsClient } = opts;

  await app.register(rateLimit, { global: false });

  // Its own scope, so the onSend hook applies to this route and no other.
  await app.register(async scope => {
    scope.addHook('onSend', openCors);
    scope.get<{ Params: { rescueId: string }; Querystring: { limit?: string } }>(
      '/api/v1/public/rescues/:rescueId/widget-pets',
      {
        config: { public: true, rateLimit: RL_FEED },
        schema: {
          tags: ['pets'],
          summary: "Public widget feed: a verified, opted-in rescue's available pets",
          // Public: no Bearer token (the document default applies one to every route).
          security: [],
          querystring: {
            type: 'object',
            properties: {
              limit: {
                type: 'string',
                description: `Pets to return, 1 to ${MAX_LIMIT} (default ${DEFAULT_LIMIT}).`,
              },
            },
          },
        },
      },
      async (req, reply) => {
        const meta = anonymousMetadata(req);
        try {
          const config = await client.getPublicEmbedConfig({ rescueId: req.params.rescueId }, meta);
          const pets = await petsClient.list(
            {
              limit: parseLimit(req.query.limit),
              statusFilter: PetsV1.PetStatus.PET_STATUS_AVAILABLE,
              typeFilter: PetsV1.PetType.PET_TYPE_UNSPECIFIED,
              sizeFilter: PetsV1.PetSize.PET_SIZE_UNSPECIFIED,
              rescueIdFilter: req.params.rescueId,
              featuredFilter: false,
            },
            meta
          );
          const body = JSON.stringify({
            success: true,
            data: {
              theme: toThemeView(config.embedTheme),
              pets: pets.pets.map(pet => toCard(pet, opts)),
            },
          });
          const etag = etagOf(body);
          reply.header('cache-control', CACHE_CONTROL).header('etag', etag);
          if (matchesEtag(req.headers['if-none-match'], etag)) {
            return reply.code(304).send();
          }
          return reply.type('application/json; charset=utf-8').send(body);
        } catch (err) {
          reply.header('cache-control', 'no-store');
          return handleGrpcError(err, reply);
        }
      }
    );
  });
};
