// REST → gRPC translation for /api/v1/pets/*.
//
// Phase 3.5 cutover: this Fastify plugin registers BEFORE the
// strangler-fig http-proxy catch-all, so Fastify's first-registered-
// wins prefix routing picks it for /api/v1/pets/* requests before the
// catch-all sees them. Same shape as routes/auth.ts.
//
// Route map (mirrors the surface the SPA + lib.pets React contexts
// already use):
//
//   GET    /api/v1/pets             → PetService.List
//   GET    /api/v1/pets/:id         → PetService.Get
//   POST   /api/v1/pets             → PetService.Create
//   PATCH  /api/v1/pets/:id         → PetService.Update
//   POST   /api/v1/pets/:id/status  → PetService.UpdateStatus
//   DELETE /api/v1/pets/:id         → PetService.Delete
//
// The authenticate middleware (Phase 2.5) already populates the
// x-user-* metadata headers — every PetService RPC requires a
// principal so we never pass anonymous traffic through.

import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import {
  PetsV1,
  type GetPetFacetsRequest,
  type ListPetsRequest,
  type UpdatePetStatusRequest,
} from '@adopt-dont-shop/proto';

import type { ApplicationsClient } from '../grpc-clients/applications-client.js';
import type { PetsClient } from '../grpc-clients/pets-client.js';
import type { RescueClient } from '../grpc-clients/rescue-client.js';

import { isSafeImageUrl } from './image-url.js';
import { readUserLocation, withDistances } from './pets-distance.js';
import { petToView, viewToCreateRequest, viewToUpdateRequest } from './pets-view.js';
import { mapWithConcurrency } from './reports.js';
import type { ServiceLogger } from '../logger.js';
import { buildMetadata } from '../middleware/metadata.js';
import { GRPC_TO_HTTP, handleGrpcError } from '../middleware/grpc-error.js';
import {
  buildPaginationEnvelope,
  MAX_PAGE_LIMIT,
  parsePagination,
} from '../middleware/pagination.js';

export type PetsRoutesOptions = {
  client: PetsClient;
  // ADS-1186: optional rescue client for attaching rescue_name to list
  // rows. When absent (partial boot / test harness) rescue_name is
  // omitted rather than failing the list.
  rescueClient?: RescueClient;
  // #1919: optional applications client + logger so /similar can drop pets that have stopped
  // accepting applications. Without the client the list is returned unfiltered.
  applicationsClient?: ApplicationsClient;
  logger?: ServiceLogger;
};

// Capacity lookups for /similar run a few at a time; the service caps the list at 24 pets.
const CAPACITY_CHECK_CONCURRENCY = 6;

// Shared pet view schema — the shape petToView() returns (snake_case,
// lowercase enum tokens, optional long-tail fields from extra_json).
const PET_VIEW_SCHEMA = {
  type: 'object',
  properties: {
    pet_id: { type: 'string' },
    name: { type: 'string' },
    rescue_id: { type: 'string' },
    // ADS-1186: rescue name enriched onto list rows. A response schema
    // drops any undeclared property (ADS-1184), so declare it here.
    rescue_name: { type: 'string' },
    type: { type: 'string' },
    status: { type: 'string' },
    gender: { type: 'string' },
    size: { type: 'string' },
    age_group: { type: 'string' },
    // Breed NAME the client renders (SwipeCard/PetCard read pet.breed). The
    // proto carries only breed_id; the display name rides in extra_json.breed
    // (the create body packs it there via pickExtra), so declare it or the
    // response schema strips it. breed_id is still surfaced for relational use.
    breed: { type: 'string' },
    short_description: { type: 'string' },
    long_description: { type: 'string' },
    age_years: { type: 'number' },
    age_months: { type: 'number' },
    color: { type: 'string' },
    archived: { type: 'boolean' },
    featured: { type: 'boolean' },
    priority_listing: { type: 'boolean' },
    special_needs: { type: 'boolean' },
    house_trained: { type: 'boolean' },
    adoption_fee: { type: 'string' },
    // Miles from the caller's ?lat&lng to the pet's rescue (search + detail).
    distance: { type: 'number' },
    temperament: { type: 'array', items: { type: 'string' } },
    tags: { type: 'array', items: { type: 'string' } },
    // Pet photos, derived by petToView from extra_json's URL list. Without
    // this the response schema would strip the array and the browse/detail
    // views would render no images (ADS: dev-seeder-strategy).
    images: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          is_primary: { type: 'boolean' },
          order_index: { type: 'number' },
        },
      },
    },
    view_count: { type: 'number' },
    favorite_count: { type: 'number' },
    application_count: { type: 'number' },
    // Staff-only (the service omits it for other readers) and only when a cap is set.
    max_open_applications: { type: 'integer' },
    available_since: { type: 'string' },
    adopted_date: { type: 'string' },
    created_at: { type: 'string' },
    updated_at: { type: 'string' },
  },
} as const;

// The image routes (ADS-1144) echo back the pet with its image_urls list.
// A response schema drops any property it doesn't declare, and the base
// view omits image_urls, so these routes serialise against this superset.
const PET_VIEW_WITH_IMAGES_SCHEMA = {
  type: 'object',
  properties: {
    ...PET_VIEW_SCHEMA.properties,
    image_urls: { type: 'array', items: { type: 'string' } },
  },
} as const;

// Per-route rate limits. Reads are chatty (SPA browse + per-pet view
// counts); writes are far less frequent so the tighter caps apply
// there. All keyed on req.ip via the plugin's default key generator.
const PETS_RATE_LIMITS = {
  list: { max: 120, timeWindow: '1 minute' },
  get: { max: 240, timeWindow: '1 minute' },
  view: { max: 60, timeWindow: '1 minute' },
  create: { max: 30, timeWindow: '1 minute' },
  update: { max: 30, timeWindow: '1 minute' },
  updateStatus: { max: 30, timeWindow: '1 minute' },
  delete: { max: 30, timeWindow: '1 minute' },
  images: { max: 30, timeWindow: '1 minute' },
  bulkUpdate: { max: 10, timeWindow: '1 minute' },
} as const;

// Bounds for the create/update bodies (ENG-1406). The body stays open
// (no additionalProperties: false) because the frontend sends a long tail of
// extra keys that pickExtra folds into extra_json.
const PET_FIELD_BOUNDS = {
  token: { type: 'string', maxLength: 100 },
  name: { type: 'string', maxLength: 200 },
  shortDescription: { type: 'string', maxLength: 500 },
  longDescription: { type: 'string', maxLength: 10_000 },
  breedName: { type: 'string', maxLength: 200 },
  fee: { type: 'string', maxLength: 32 },
  feeInput: { type: ['string', 'number'], maxLength: 32 },
  list: { type: 'array', maxItems: 50, items: { type: 'string', maxLength: 100 } },
  // Per-pet application cap: a positive integer. PATCH also takes null to remove it.
  applicationCap: { type: 'integer', minimum: 1 },
  applicationCapOrNull: { type: ['integer', 'null'], minimum: 1 },
} as const;

// Alias keys the pets-view adapter also reads. Without bounds on them an
// over-cap value sent under the camelCase / fallback spelling skips the caps.
const PET_ALIAS_BOUNDS = {
  shortDescription: PET_FIELD_BOUNDS.shortDescription,
  longDescription: PET_FIELD_BOUNDS.longDescription,
  ageGroup: PET_FIELD_BOUNDS.token,
  breed_id: PET_FIELD_BOUNDS.token,
  breedId: PET_FIELD_BOUNDS.token,
  secondary_breed_id: PET_FIELD_BOUNDS.token,
  secondaryBreedId: PET_FIELD_BOUNDS.token,
  breed: PET_FIELD_BOUNDS.breedName,
  secondary_breed: PET_FIELD_BOUNDS.breedName,
  secondaryBreed: PET_FIELD_BOUNDS.breedName,
  adoptionFee: PET_FIELD_BOUNDS.feeInput,
  adoption_fee_minor: PET_FIELD_BOUNDS.feeInput,
  adoption_fee_currency: PET_FIELD_BOUNDS.token,
  maxOpenApplications: PET_FIELD_BOUNDS.applicationCapOrNull,
} as const;

// The status route still takes a small bespoke body (the create/update
// payloads are adapted from the frontend shape in pets-view.ts).
type UpdateStatusBody = {
  toStatus?: string;
  reason?: string;
};

// The pets service enforces the same cap.
const PET_DELETION_REASON_MAX_LENGTH = 500;

// DELETE /api/v1/pets/:id takes an optional `{ reason?: string }` body. The
// reason is trimmed, and a blank one is no reason.
const DeletePetBodySchema = z
  .object({
    reason: z
      .string()
      .trim()
      .max(
        PET_DELETION_REASON_MAX_LENGTH,
        `reason must be at most ${PET_DELETION_REASON_MAX_LENGTH} characters`
      )
      .optional(),
  })
  .nullish();

// Admin Pets-page bulk actions. Each operation fans out to the matching
// per-pet RPC (so each pet gets full validation + its own authz), and the
// per-pet outcomes are collected into the SPA's BulkPetResult envelope.
type BulkUpdateBody = {
  petIds?: string[];
  operation?: string;
  data?: { status?: string; featured?: boolean };
  reason?: string;
};

const BULK_PET_OPERATIONS = ['update_status', 'archive', 'feature', 'delete'];

// ADS-1323: petIds fanned out one gRPC call per id with no cap — an
// unbounded array is a fan-out DoS vector, the same class of bug commit
// 08dc01a fixed for reports/execute. Both the schema's maxItems (fails
// fast on Fastify's body validation) and this runtime constant (used for
// the bounded-concurrency worker pool below) share the one value.
const MAX_BULK_PET_IDS = 100;
const BULK_PET_CONCURRENCY_LIMIT = 5;

export const registerPetsRoutes = async (
  app: FastifyInstance,
  opts: PetsRoutesOptions
): Promise<void> => {
  const { client, rescueClient, applicationsClient, logger } = opts;

  await app.register(rateLimit, { global: false });

  app.get(
    '/api/v1/pets',
    {
      config: { public: true, rateLimit: PETS_RATE_LIMITS.list },
      schema: {
        tags: ['pets'],
        summary: 'List pets with pagination and optional filters',
        // Querystring is documented only — no `required`, no integer
        // coercion (the existing handler does its own parseInt). Keeps
        // OpenAPI useful for SDK generation without changing runtime
        // validation behaviour.
        querystring: {
          type: 'object',
          properties: {
            cursor: { type: 'string' },
            limit: { type: 'string' },
            status: { type: 'string' },
            type: { type: 'string' },
            size: { type: 'string' },
            rescueId: { type: 'string' },
            featured: { type: 'string' },
            page: { type: 'string' },
            search: { type: 'string' },
            breed: { type: 'string' },
            gender: { type: 'string' },
            ageGroup: { type: 'string' },
            sortBy: { type: 'string' },
            sortOrder: { type: 'string' },
            // LEGACY: the caller's coordinates now arrive in the
            // x-client-location header; these are only read for stale
            // clients. Used in memory only; never logged or stored.
            lat: { type: 'string' },
            lng: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: { type: 'array', items: PET_VIEW_SCHEMA },
              pagination: {
                type: 'object',
                properties: {
                  page: { type: 'number' },
                  limit: { type: 'number' },
                  total: { type: 'number' },
                  totalPages: { type: 'number' },
                  hasNext: { type: 'boolean' },
                  hasPrev: { type: 'boolean' },
                },
              },
            },
          },
          400: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const query = req.query as Record<string, string | undefined>;
      const pagination = parsePagination(query, { page: 1, limit: 20 });
      if (!pagination.ok) {
        return reply.code(400).send({ error: pagination.error });
      }
      // Offset/page mode: always pass `page` so the handler runs its COUNT(*)
      // and returns a real `total`, which drives the canonical pagination
      // envelope every datatable reads.
      const grpcReq: ListPetsRequest = {
        cursor: query.cursor,
        limit: pagination.limit,
        statusFilter: parseStatus(query.status),
        typeFilter: parseType(query.type),
        sizeFilter: parseSize(query.size),
        rescueIdFilter: query.rescueId,
        featuredFilter: query.featured === 'true',
        page: pagination.page,
        search: query.search,
        breed: query.breed,
        genderFilter: parseGender(query.gender),
        ageGroupFilter: parseAgeGroup(query.ageGroup),
        sortBy: query.sortBy,
        sortOrder: query.sortOrder,
      };
      const meta = buildMetadata(req);
      try {
        const res = await client.list(grpcReq, meta);
        // ADS-1186: attach the rescue name to each row for the admin table.
        const named = await enrichPetsWithRescueName(res.pets.map(petToView), rescueClient, meta);
        // Optional x-client-location header: miles from the caller to each
        // pet's rescue.
        const data = await withDistances(
          named,
          readUserLocation({ headers: req.headers, query }),
          rescueClient,
          meta
        );
        return reply.send({
          success: true,
          data,
          pagination: buildPaginationEnvelope({
            mode: 'offset',
            page: pagination.page,
            limit: pagination.limit,
            total: res.total ?? 0,
          }),
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // /stats must register BEFORE the dynamic /:id route so the literal
  // segment wins Fastify's first-registered-wins matcher.
  app.get(
    '/api/v1/pets/stats',
    {
      schema: {
        tags: ['pets'],
        summary: 'Get pet statistics, optionally filtered by rescue',
        querystring: {
          type: 'object',
          properties: {
            rescueId: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: { type: 'object', additionalProperties: true },
            },
          },
          400: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const query = req.query as Record<string, string | undefined>;
      try {
        const res = await client.getStats({ rescueIdFilter: query.rescueId }, buildMetadata(req));
        return reply.send({ success: true, data: res });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // /facets must register BEFORE the dynamic /:id route so the literal
  // segment wins Fastify's first-registered-wins matcher. Facet counts
  // (per type / size / status) for the current filter set — standard
  // faceted-search narrowing, each dimension excludes its own filter.
  app.get(
    '/api/v1/pets/facets',
    {
      config: { rateLimit: PETS_RATE_LIMITS.list },
      schema: {
        tags: ['pets'],
        summary: 'Get pet facet counts (type/size/status) for the current filter set',
        querystring: {
          type: 'object',
          properties: {
            status: { type: 'string' },
            type: { type: 'string' },
            size: { type: 'string' },
            rescueId: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: {
                type: 'object',
                properties: {
                  facets: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string' },
                        values: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              value: { type: 'string' },
                              count: { type: 'number' },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          400: {
            type: 'object',
            properties: { success: { type: 'boolean' }, error: { type: 'string' } },
          },
        },
      },
    },
    async (req, reply) => {
      const query = req.query as Record<string, string | undefined>;
      const grpcReq: GetPetFacetsRequest = {
        statusFilter: parseStatus(query.status),
        typeFilter: parseType(query.type),
        sizeFilter: parseSize(query.size),
        rescueIdFilter: query.rescueId,
      };
      try {
        const res = await client.getPetFacets(grpcReq, buildMetadata(req));
        return reply.send({ success: true, data: { facets: res.facets } });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // GET /api/v1/pets/favorites/user — the caller's own favourites. Static
  // path, so it must register BEFORE the dynamic /:id route. Returns the
  // monolith shape { success, data: { pets, total, ... } } the SPA reads.
  app.get(
    '/api/v1/pets/favorites/user',
    {
      schema: {
        tags: ['pets'],
        summary: "List the authenticated user's favourite pets",
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: {
                type: 'object',
                properties: {
                  pets: { type: 'array', items: PET_VIEW_SCHEMA },
                  total: { type: 'number' },
                  page: { type: 'number' },
                  totalPages: { type: 'number' },
                },
              },
            },
          },
          400: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.listUserFavorites({}, buildMetadata(req));
        const pets = res.pets.map(petToView);
        return reply.send({
          success: true,
          data: { pets, total: pets.length, page: 1, totalPages: 1 },
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // Breed catalogue — static-prefixed so it wins over /:id in the router.
  // `GET /api/v1/pets/breeds` (all species) and `/api/v1/pets/breeds/:type`.
  const BREEDS_RESPONSE = {
    200: {
      type: 'object',
      properties: {
        success: { type: 'boolean' },
        data: { type: 'array', items: { type: 'string' } },
      },
    },
    400: { type: 'object', properties: { error: { type: 'string' } } },
  } as const;

  app.get(
    '/api/v1/pets/breeds',
    {
      config: { public: true, rateLimit: PETS_RATE_LIMITS.get },
      schema: {
        tags: ['pets'],
        summary: 'List all breed names across every species',
        response: BREEDS_RESPONSE,
      },
    },
    async (req, reply) => {
      try {
        const res = await client.listBreeds({}, buildMetadata(req));
        return reply.send({ success: true, data: res.breeds });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<{ Params: { type: string } }>(
    '/api/v1/pets/breeds/:type',
    {
      config: { public: true, rateLimit: PETS_RATE_LIMITS.get },
      schema: {
        tags: ['pets'],
        summary: 'List breed names for a species',
        params: { type: 'object', properties: { type: { type: 'string' } }, required: ['type'] },
        response: BREEDS_RESPONSE,
      },
    },
    async (req, reply) => {
      try {
        const res = await client.listBreeds({ species: req.params.type }, buildMetadata(req));
        return reply.send({ success: true, data: res.breeds });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // GET /api/v1/pets/:id/similar — "you might also like" recommendations.
  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>(
    '/api/v1/pets/:id/similar',
    {
      config: { public: true, rateLimit: PETS_RATE_LIMITS.get },
      schema: {
        tags: ['pets'],
        summary: 'List pets similar to the given pet',
        params: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
        querystring: { type: 'object', properties: { limit: { type: 'string' } } },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: { type: 'array', items: PET_VIEW_SCHEMA },
            },
          },
          400: { type: 'object', properties: { error: { type: 'string' } } },
        },
      },
    },
    async (req, reply) => {
      const rawLimit = Number(req.query.limit);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 0;
      // ADS-1275: no silent clamp — reject an out-of-range limit rather than
      // forwarding it unbounded, matching the GET /api/v1/pets convention
      // (parsePagination's MAX_PAGE_LIMIT).
      if (limit > MAX_PAGE_LIMIT) {
        return reply.code(400).send({ error: `limit must be <= ${MAX_PAGE_LIMIT}` });
      }
      try {
        const res = await client.getSimilarPets(
          { petId: req.params.id, limit },
          buildMetadata(req)
        );
        const meta = buildMetadata(req);
        // The service already returns only available, non-archived pets (so adopted and held pets
        // never appear). Cap-paused pets are dropped here. The service hides the cap from
        // non-staff readers, so we cannot tell which pets are capped: ask for every one. The RPC is
        // cheap and answers false for uncapped pets. A failed lookup keeps the pet (fail open).
        const settled = await mapWithConcurrency(
          res.pets,
          CAPACITY_CHECK_CONCURRENCY,
          async pet => {
            if (!applicationsClient) {
              return false;
            }
            try {
              const cap = await applicationsClient.getPetApplicationCapacity(
                { petId: pet.petId },
                meta
              );
              return cap.applicationsPaused;
            } catch (capErr) {
              logger?.warn('similar pet capacity check failed', { petId: pet.petId }, capErr);
              return false;
            }
          }
        );
        const open = res.pets.filter((_, i) => {
          const outcome = settled[i];
          return !(outcome.status === 'fulfilled' && outcome.value);
        });
        return reply.send({ success: true, data: open.map(petToView) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/pets/:id',
    {
      config: { public: true, rateLimit: PETS_RATE_LIMITS.get },
      schema: {
        tags: ['pets'],
        summary: 'Get a single pet by ID',
        params: {
          type: 'object',
          properties: {
            id: { type: 'string' },
          },
          required: ['id'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: PET_VIEW_SCHEMA,
            },
          },
          400: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const meta = buildMetadata(req);
        const res = await client.get({ petId: req.params.id }, meta);
        if (res.pet === undefined) {
          return reply.code(404).send({ success: false, error: 'pet not found' });
        }
        // Optional x-client-location header: miles from the caller to the
        // pet's rescue.
        const [data] = await withDistances(
          [petToView(res.pet)],
          readUserLocation({
            headers: req.headers,
            query: req.query as { lat?: string; lng?: string },
          }),
          rescueClient,
          meta
        );
        return reply.send({ success: true, data });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // Detail-page view beacon. GET /pets/:id is also read for background
  // lookups (e.g. the application dashboard), so a view is only counted when
  // the detail page explicitly reports one. Authenticated callers only.
  app.post<{ Params: { id: string } }>(
    '/api/v1/pets/:id/view',
    {
      config: { rateLimit: PETS_RATE_LIMITS.view },
      schema: {
        tags: ['pets'],
        summary: 'Record that the authenticated user viewed a pet detail page',
        params: {
          type: 'object',
          properties: {
            id: { type: 'string' },
          },
          required: ['id'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: {
                type: 'object',
                properties: {
                  recorded: { type: 'boolean' },
                },
              },
            },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.recordPetView({ petId: req.params.id }, buildMetadata(req));
        return reply.send({ success: true, data: { recorded: res.recorded } });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post(
    '/api/v1/pets',
    {
      config: { rateLimit: PETS_RATE_LIMITS.create },
      schema: {
        tags: ['pets'],
        summary: 'Create a new pet listing',
        body: {
          type: 'object',
          properties: {
            name: PET_FIELD_BOUNDS.name,
            rescue_id: PET_FIELD_BOUNDS.token,
            type: PET_FIELD_BOUNDS.token,
            status: PET_FIELD_BOUNDS.token,
            gender: PET_FIELD_BOUNDS.token,
            size: PET_FIELD_BOUNDS.token,
            age_group: PET_FIELD_BOUNDS.token,
            short_description: PET_FIELD_BOUNDS.shortDescription,
            long_description: PET_FIELD_BOUNDS.longDescription,
            age_years: { type: 'number' },
            age_months: { type: 'number' },
            adoption_fee: PET_FIELD_BOUNDS.fee,
            special_needs: { type: 'boolean' },
            house_trained: { type: 'boolean' },
            featured: { type: 'boolean' },
            priority_listing: { type: 'boolean' },
            max_open_applications: PET_FIELD_BOUNDS.applicationCap,
            temperament: PET_FIELD_BOUNDS.list,
            tags: PET_FIELD_BOUNDS.list,
            ...PET_ALIAS_BOUNDS,
            rescueId: PET_FIELD_BOUNDS.token,
          },
        },
        response: {
          201: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: PET_VIEW_SCHEMA,
            },
          },
          500: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
          400: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      // Stage B: adapt the frontend snake_case/token payload → proto.
      const grpcReq = viewToCreateRequest(req.body);
      try {
        const res = await client.create(grpcReq, buildMetadata(req));
        if (res.pet === undefined) {
          return reply.code(500).send({ success: false, error: 'create returned no pet' });
        }
        return reply.code(201).send({ success: true, data: petToView(res.pet) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/pets/:id',
    {
      config: { rateLimit: PETS_RATE_LIMITS.update },
      schema: {
        tags: ['pets'],
        summary: 'Update an existing pet listing',
        params: {
          type: 'object',
          properties: {
            id: { type: 'string' },
          },
          required: ['id'],
        },
        body: {
          type: 'object',
          properties: {
            name: PET_FIELD_BOUNDS.name,
            status: PET_FIELD_BOUNDS.token,
            gender: PET_FIELD_BOUNDS.token,
            size: PET_FIELD_BOUNDS.token,
            age_group: PET_FIELD_BOUNDS.token,
            short_description: PET_FIELD_BOUNDS.shortDescription,
            long_description: PET_FIELD_BOUNDS.longDescription,
            age_years: { type: 'number' },
            age_months: { type: 'number' },
            adoption_fee: PET_FIELD_BOUNDS.fee,
            special_needs: { type: 'boolean' },
            house_trained: { type: 'boolean' },
            featured: { type: 'boolean' },
            priority_listing: { type: 'boolean' },
            max_open_applications: PET_FIELD_BOUNDS.applicationCapOrNull,
            temperament: PET_FIELD_BOUNDS.list,
            tags: PET_FIELD_BOUNDS.list,
            ...PET_ALIAS_BOUNDS,
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: PET_VIEW_SCHEMA,
            },
          },
          400: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const grpcReq = viewToUpdateRequest(req.params.id, req.body);
      try {
        const res = await client.update(grpcReq, buildMetadata(req));
        if (res.pet === undefined) {
          return reply.code(404).send({ success: false, error: 'pet not found' });
        }
        return reply.send({ success: true, data: petToView(res.pet) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/pets/:id/status',
    {
      config: { rateLimit: PETS_RATE_LIMITS.updateStatus },
      schema: {
        tags: ['pets'],
        summary: 'Update the adoption status of a pet',
        params: {
          type: 'object',
          properties: {
            id: { type: 'string' },
          },
          required: ['id'],
        },
        body: {
          type: 'object',
          properties: {
            toStatus: { type: 'string' },
            reason: { type: 'string' },
          },
          required: ['toStatus'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: PET_VIEW_SCHEMA,
            },
          },
          400: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const body = (req.body ?? {}) as UpdateStatusBody;
      const grpcReq: UpdatePetStatusRequest = {
        petId: req.params.id,
        toStatus: parseStatus(body.toStatus),
        reason: body.reason,
      };
      try {
        const res = await client.updateStatus(grpcReq, buildMetadata(req));
        if (res.pet === undefined) {
          return reply.code(404).send({ success: false, error: 'pet not found' });
        }
        return reply.send({ success: true, data: petToView(res.pet) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.delete<{ Params: { id: string }; Body: unknown }>(
    '/api/v1/pets/:id',
    {
      config: { rateLimit: PETS_RATE_LIMITS.delete },
      schema: {
        tags: ['pets'],
        summary: 'Delete a pet listing',
        params: {
          type: 'object',
          properties: {
            id: { type: 'string' },
          },
          required: ['id'],
        },
        // The optional `{ reason?: string }` body is checked in the handler, not
        // with a `body` schema: Fastify rejects a DELETE with no body against
        // one, and a bodiless DELETE must stay valid.
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
            },
          },
          400: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const parsed = DeletePetBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          success: false,
          error: parsed.error.issues[0]?.message ?? 'invalid body',
        });
      }
      const reason = parsed.data?.reason || undefined;
      try {
        await client.delete({ petId: req.params.id, reason }, buildMetadata(req));
        return reply.send({ success: true });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // --- Pet images: append / remove URLs on the pet (ADS-1144) ---------
  //
  // The pets proto carries no dedicated image field, so image URLs ride in
  // the pet's extra_json under `image_urls`. Both routes read the current
  // pet, merge the URL list, and forward the whole (preserved) extra_json
  // back through PetService.Update — the GET → mutate → Update round-trip
  // the lib.pets image manager drives. Authorisation is the pets service's
  // rescue-scoped Update check; the gateway only translates + forwards.

  app.post<{ Params: { id: string } }>(
    '/api/v1/pets/:id/images',
    {
      config: { rateLimit: PETS_RATE_LIMITS.images },
      schema: {
        tags: ['pets'],
        summary: 'Append already-uploaded image URLs to a pet',
        params: {
          type: 'object',
          properties: {
            id: { type: 'string' },
          },
          required: ['id'],
        },
        body: {
          type: 'object',
          properties: {
            images: { type: 'array', items: { type: 'string' } },
            urls: { type: 'array', items: { type: 'string' } },
            url: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: PET_VIEW_WITH_IMAGES_SCHEMA,
            },
          },
          400: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const incoming = collectUrls(req.body);
      if (incoming.length === 0) {
        return reply
          .code(400)
          .send({ success: false, error: 'at least one image url is required' });
      }
      if (incoming.some(u => !isSafeImageUrl(u))) {
        return reply.code(400).send({
          success: false,
          error: 'each image url must be a same-origin path or https platform URL',
        });
      }
      const metadata = buildMetadata(req);
      try {
        const current = await client.get({ petId: req.params.id }, metadata);
        if (current.pet === undefined) {
          return reply.code(404).send({ success: false, error: 'pet not found' });
        }
        const extra = parseExtra(current.pet.extraJson);
        const merged = [...new Set([...readImageUrls(extra), ...incoming])];
        const res = await client.update(
          { petId: req.params.id, extraJson: JSON.stringify({ ...extra, image_urls: merged }) },
          metadata
        );
        if (res.pet === undefined) {
          return reply.code(404).send({ success: false, error: 'pet not found' });
        }
        return reply.send({ success: true, data: petToView(res.pet) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.delete<{ Params: { id: string }; Querystring: { imageUrl?: string; url?: string } }>(
    '/api/v1/pets/:id/images',
    {
      config: { rateLimit: PETS_RATE_LIMITS.images },
      schema: {
        tags: ['pets'],
        summary: 'Remove an image URL from a pet',
        params: {
          type: 'object',
          properties: {
            id: { type: 'string' },
          },
          required: ['id'],
        },
        querystring: {
          type: 'object',
          properties: {
            imageUrl: { type: 'string' },
            url: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: PET_VIEW_WITH_IMAGES_SCHEMA,
            },
          },
          400: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const target = req.query.imageUrl ?? req.query.url;
      if (target === undefined || target === '') {
        return reply.code(400).send({ success: false, error: 'imageUrl is required' });
      }
      const metadata = buildMetadata(req);
      try {
        const current = await client.get({ petId: req.params.id }, metadata);
        if (current.pet === undefined) {
          return reply.code(404).send({ success: false, error: 'pet not found' });
        }
        const extra = parseExtra(current.pet.extraJson);
        const remaining = readImageUrls(extra).filter(u => u !== target);
        const res = await client.update(
          { petId: req.params.id, extraJson: JSON.stringify({ ...extra, image_urls: remaining }) },
          metadata
        );
        if (res.pet === undefined) {
          return reply.code(404).send({ success: false, error: 'pet not found' });
        }
        return reply.send({ success: true, data: petToView(res.pet) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // POST /api/v1/pets/bulk-update — admin bulk actions. Fans out per pet to
  // the matching RPC; per-pet failures (auth, illegal transition, …) are
  // collected rather than failing the whole batch, mirroring the rescues
  // bulk-update route.
  app.post<{ Body: BulkUpdateBody }>(
    '/api/v1/pets/bulk-update',
    {
      config: { rateLimit: PETS_RATE_LIMITS.bulkUpdate },
      schema: {
        tags: ['pets'],
        summary: 'Bulk update pets (status / archive / feature / delete)',
        body: {
          type: 'object',
          properties: {
            petIds: {
              type: 'array',
              items: { type: 'string' },
              maxItems: MAX_BULK_PET_IDS,
            },
            operation: {
              type: 'string',
              enum: ['update_status', 'archive', 'feature', 'delete'],
            },
            data: {
              type: 'object',
              properties: {
                status: { type: 'string' },
                // 'feature' only: false unfeatures. Defaults to true.
                featured: { type: 'boolean' },
              },
            },
            reason: { type: 'string' },
          },
          required: ['petIds', 'operation'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              message: { type: 'string' },
              data: {
                type: 'object',
                properties: {
                  successCount: { type: 'number' },
                  failedCount: { type: 'number' },
                  errors: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        petId: { type: 'string' },
                        error: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          },
          400: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const body = req.body ?? {};
      const petIds = body.petIds ?? [];
      const operation = body.operation ?? '';
      if (petIds.length === 0) {
        return reply.code(400).send({ success: false, error: 'petIds is required' });
      }
      // Defence-in-depth backstop to the schema's maxItems: reject an
      // over-cap list before any gRPC fan-out fires.
      if (petIds.length > MAX_BULK_PET_IDS) {
        return reply.code(400).send({
          success: false,
          error: `petIds exceeds the maximum of ${MAX_BULK_PET_IDS}`,
        });
      }
      if (!BULK_PET_OPERATIONS.includes(operation)) {
        return reply.code(400).send({
          success: false,
          error: `operation must be one of ${BULK_PET_OPERATIONS.join(', ')}`,
        });
      }

      let toStatus = PetsV1.PetStatus.PET_STATUS_UNSPECIFIED;
      if (operation === 'update_status') {
        toStatus = parseStatus(body.data?.status);
        if (toStatus === PetsV1.PetStatus.PET_STATUS_UNSPECIFIED) {
          return reply
            .code(400)
            .send({ success: false, error: 'data.status is required for update_status' });
        }
      }

      const metadata = buildMetadata(req);
      const runOne = (petId: string): Promise<unknown> => {
        switch (operation) {
          case 'update_status':
            return client.updateStatus({ petId, toStatus, reason: body.reason }, metadata);
          case 'archive':
            return client.update({ petId, archived: true }, metadata);
          case 'feature':
            return client.update({ petId, featured: body.data?.featured ?? true }, metadata);
          default:
            return client.delete({ petId }, metadata);
        }
      };

      // Bounded concurrency (ADS-1323) — mirrors reports.ts's mapWithConcurrency
      // fix for POST /reports/execute (commit 08dc01a): fan out at most
      // BULK_PET_CONCURRENCY_LIMIT gRPC calls at once instead of firing all
      // of petIds via Promise.all simultaneously.
      const settled = await mapWithConcurrency(petIds, BULK_PET_CONCURRENCY_LIMIT, runOne);
      const errors = petIds
        .map((petId, i) => ({ petId, result: settled[i] }))
        .filter(
          (r): r is { petId: string; result: PromiseRejectedResult } =>
            r.result.status === 'rejected'
        )
        .map(r => ({ petId: r.petId, error: grpcMessage(r.result.reason) }));
      const successCount = petIds.length - errors.length;

      return reply.send({
        success: true,
        message: `Updated ${successCount} of ${petIds.length} pets`,
        data: { successCount, failedCount: errors.length, errors },
      });
    }
  );

  // --- Per-user favourites: /api/v1/pets/:id/favorite[/status] --------

  app.get<{ Params: { id: string } }>(
    '/api/v1/pets/:id/favorite/status',
    {
      schema: {
        tags: ['pets'],
        summary: 'Check whether the authenticated user has favourited a pet',
        params: {
          type: 'object',
          properties: {
            id: { type: 'string' },
          },
          required: ['id'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: {
                type: 'object',
                properties: {
                  isFavorite: { type: 'boolean' },
                },
              },
            },
          },
          400: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.getFavoriteStatus({ petId: req.params.id }, buildMetadata(req));
        return reply.send({ success: true, data: { isFavorite: res.isFavorite } });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/pets/:id/favorite',
    {
      schema: {
        tags: ['pets'],
        summary: 'Add a pet to the authenticated user favourites',
        params: {
          type: 'object',
          properties: {
            id: { type: 'string' },
          },
          required: ['id'],
        },
        response: {
          201: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: {
                type: 'object',
                properties: {
                  favorited: { type: 'boolean' },
                },
              },
            },
          },
          500: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
          400: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.addFavorite({ petId: req.params.id }, buildMetadata(req));
        return reply.code(201).send({ success: true, data: { favorited: res.favorited } });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/pets/:id/favorite',
    {
      schema: {
        tags: ['pets'],
        summary: 'Remove a pet from the authenticated user favourites',
        params: {
          type: 'object',
          properties: {
            id: { type: 'string' },
          },
          required: ['id'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: {
                type: 'object',
                properties: {
                  removed: { type: 'boolean' },
                },
              },
            },
          },
          400: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              error: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.removeFavorite({ petId: req.params.id }, buildMetadata(req));
        return reply.send({ success: true, data: { removed: res.removed } });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );
};

// --- Helpers ---------------------------------------------------------

// List enrichment (ADS-1186). The pets list carries rescue_id but not the
// rescue NAME the admin Pets table shows. Enrich each row at the gateway
// from the page's UNIQUE rescue ids — a deduped fan-out to the rescue
// client (page sizes are ~20-25, no batch RPC). A per-lookup failure is
// tolerated (rescue_name is left off that row), and a missing client skips
// enrichment entirely.
async function enrichPetsWithRescueName(
  views: ReadonlyArray<Record<string, unknown>>,
  rescueClient: RescueClient | undefined,
  meta: ReturnType<typeof buildMetadata>
): Promise<Array<Record<string, unknown>>> {
  if (rescueClient === undefined) {
    return [...views];
  }
  const rescueIds = [
    ...new Set(
      views.map(v => v.rescue_id).filter((id): id is string => typeof id === 'string' && id !== '')
    ),
  ];
  const names = new Map<string, string>();
  await Promise.all(
    rescueIds.map(async rescueId => {
      try {
        const res = await rescueClient.get({ rescueId }, meta);
        const name = res.rescue?.name;
        if (name !== undefined) {
          names.set(rescueId, name);
        }
      } catch {
        // Tolerated: leave rescue_name off this row.
      }
    })
  );
  return views.map(v => {
    const rescueId = typeof v.rescue_id === 'string' ? v.rescue_id : '';
    const name = names.get(rescueId);
    return name === undefined ? v : { ...v, rescue_name: name };
  });
}

// Pet images (ADS-1144). Image URLs live in the pet's extra_json under
// `image_urls`; these read/merge that one key without disturbing the rest
// of the long-tail blob the service round-trips.
function parseExtra(json: string | undefined): Record<string, unknown> {
  if (!json) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function readImageUrls(extra: Record<string, unknown>): string[] {
  const raw = extra.image_urls;
  return Array.isArray(raw) ? raw.filter((u): u is string => typeof u === 'string') : [];
}

// Gather the URL(s) the caller sent. lib.pets posts `{ images: string[] }`;
// `{ urls }` and a single `{ url }` are accepted as documented alternates.
function collectUrls(body: unknown): string[] {
  const b = (body ?? {}) as { images?: unknown; urls?: unknown; url?: unknown };
  const fromArray = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((u): u is string => typeof u === 'string' && u.trim() !== '') : [];
  const single = typeof b.url === 'string' && b.url.trim() !== '' ? [b.url] : [];
  return [...fromArray(b.images), ...fromArray(b.urls), ...single];
}

// Enum parsers — accept the canonical DB string (`available`, `dog`,
// `large`) AND the SCREAMING proto form (`PET_STATUS_AVAILABLE`).
// Unknown values coerce to UNSPECIFIED so the service's own
// INVALID_ARGUMENT guard produces a clean 400.

// Best-effort human message from a rejected gRPC call, for the per-pet
// error list in the bulk-update envelope. Mirrors handleGrpcError's 4xx-vs-5xx
// policy (and applications.ts describeGrpcError), reusing the GRPC_TO_HTTP
// table: a server-side (5xx) gRPC error — e.g. an INTERNAL wrapping a raw pg
// driver message — must not leak internal detail, so it returns a generic
// message; only client-facing 4xx text is forwarded (ADS-1121).
function grpcMessage(err: unknown): string {
  if (err && typeof err === 'object') {
    const code = 'code' in err && typeof err.code === 'number' ? err.code : undefined;
    if (code !== undefined && (GRPC_TO_HTTP[code] || 500) >= 500) {
      return 'internal_error';
    }
    if ('details' in err && typeof err.details === 'string') {
      return err.details;
    }
    if ('message' in err && typeof err.message === 'string') {
      return err.message;
    }
  }
  return 'operation failed';
}

function parseStatus(raw: string | undefined): PetsV1.PetStatus {
  if (!raw) {
    return PetsV1.PetStatus.PET_STATUS_UNSPECIFIED;
  }
  const upper = `PET_STATUS_${raw.toUpperCase()}`;
  const candidate = Object.values(PetsV1.PetStatus).includes(upper as never) ? upper : raw;
  const out = PetsV1.petStatusFromJSON(candidate);
  return out === PetsV1.PetStatus.UNRECOGNIZED ? PetsV1.PetStatus.PET_STATUS_UNSPECIFIED : out;
}

function parseType(raw: string | undefined): PetsV1.PetType {
  if (!raw) {
    return PetsV1.PetType.PET_TYPE_UNSPECIFIED;
  }
  const upper = `PET_TYPE_${raw.toUpperCase()}`;
  const candidate = Object.values(PetsV1.PetType).includes(upper as never) ? upper : raw;
  const out = PetsV1.petTypeFromJSON(candidate);
  return out === PetsV1.PetType.UNRECOGNIZED ? PetsV1.PetType.PET_TYPE_UNSPECIFIED : out;
}

function parseSize(raw: string | undefined): PetsV1.PetSize {
  if (!raw) {
    return PetsV1.PetSize.PET_SIZE_UNSPECIFIED;
  }
  const upper = `PET_SIZE_${raw.toUpperCase()}`;
  const candidate = Object.values(PetsV1.PetSize).includes(upper as never) ? upper : raw;
  const out = PetsV1.petSizeFromJSON(candidate);
  return out === PetsV1.PetSize.UNRECOGNIZED ? PetsV1.PetSize.PET_SIZE_UNSPECIFIED : out;
}

function parseGender(raw: string | undefined): PetsV1.PetGender {
  if (!raw) {
    return PetsV1.PetGender.PET_GENDER_UNSPECIFIED;
  }
  const upper = `PET_GENDER_${raw.toUpperCase()}`;
  const candidate = Object.values(PetsV1.PetGender).includes(upper as never) ? upper : raw;
  const out = PetsV1.petGenderFromJSON(candidate);
  return out === PetsV1.PetGender.UNRECOGNIZED ? PetsV1.PetGender.PET_GENDER_UNSPECIFIED : out;
}

function parseAgeGroup(raw: string | undefined): PetsV1.PetAgeGroup {
  if (!raw) {
    return PetsV1.PetAgeGroup.PET_AGE_GROUP_UNSPECIFIED;
  }
  const upper = `PET_AGE_GROUP_${raw.toUpperCase()}`;
  const candidate = Object.values(PetsV1.PetAgeGroup).includes(upper as never) ? upper : raw;
  const out = PetsV1.petAgeGroupFromJSON(candidate);
  return out === PetsV1.PetAgeGroup.UNRECOGNIZED
    ? PetsV1.PetAgeGroup.PET_AGE_GROUP_UNSPECIFIED
    : out;
}
