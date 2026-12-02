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
import {
  AddFavoriteResponseSchema,
  AddPetImagesBodySchema,
  BareErrorSchema,
  BreedsResponseSchema,
  BULK_PET_OPERATIONS,
  BulkUpdatePetsBodySchema,
  BulkUpdatePetsResponseSchema,
  CreatePetBodySchema,
  DeletePetBodySchema,
  DeletePetReasonSchema,
  type DeletePetReason,
  DeletePetResponseSchema,
  FavoriteStatusResponseSchema,
  ListPetsQuerySchema,
  ListPetsResponseSchema,
  MAX_BULK_PET_IDS,
  PetBreedTypeParamsSchema,
  PetEnvelopeSchema,
  PetErrorSchema,
  PetFacetsQuerySchema,
  PetFacetsResponseSchema,
  PetIdParamsSchema,
  PetImagesResponseSchema,
  PetListEnvelopeSchema,
  PetStatsQuerySchema,
  PetStatsResponseSchema,
  RecordPetViewResponseSchema,
  RemoveFavoriteResponseSchema,
  RemovePetImageQuerySchema,
  SimilarPetsQuerySchema,
  UpdatePetBodySchema,
  UpdatePetStatusBodySchema,
  UserFavoritesResponseSchema,
} from './pets.schemas.js';
import { readUserLocation, withDistances } from './pets-distance.js';
import { petToView, viewToCreateRequest, viewToUpdateRequest } from './pets-view.js';
import { requestSchema, responseSchema } from './route-schema.js';
import { mapWithConcurrency } from './reports.js';
import type { ServiceLogger } from '../logger.js';
import { OPTIONAL_BODY } from '../openapi-optional-body.js';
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

// The status route still takes a small bespoke body (the create/update
// payloads are adapted from the frontend shape in pets-view.ts).
type UpdateStatusBody = {
  toStatus?: string;
  reason?: string;
};

// Admin Pets-page bulk actions. Each operation fans out to the matching
// per-pet RPC (so each pet gets full validation + its own authz), and the
// per-pet outcomes are collected into the SPA's BulkPetResult envelope.
type BulkUpdateBody = {
  petIds?: string[];
  operation?: string;
  data?: { status?: string; featured?: boolean };
  reason?: string;
};

// Widened to string[] so the handler can test an arbitrary body value.
const BULK_PET_OPERATION_NAMES: readonly string[] = BULK_PET_OPERATIONS;

// ADS-1323: petIds fanned out one gRPC call per id with no cap — an
// unbounded array is a fan-out DoS vector, the same class of bug commit
// 08dc01a fixed for reports/execute. Both the schema's maxItems (fails
// fast on Fastify's body validation) and the handler's backstop below share
// MAX_BULK_PET_IDS (pets.schemas.ts).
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
        // Querystring is documented only — values stay strings, nothing is
        // required (the handler does its own parsing).
        querystring: requestSchema(ListPetsQuerySchema),
        response: {
          200: responseSchema(ListPetsResponseSchema),
          400: responseSchema(PetErrorSchema),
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
        querystring: requestSchema(PetStatsQuerySchema),
        response: {
          200: responseSchema(PetStatsResponseSchema),
          400: responseSchema(PetErrorSchema),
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
        querystring: requestSchema(PetFacetsQuerySchema),
        response: {
          200: responseSchema(PetFacetsResponseSchema),
          400: responseSchema(PetErrorSchema),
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
          200: responseSchema(UserFavoritesResponseSchema),
          400: responseSchema(PetErrorSchema),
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
    200: responseSchema(BreedsResponseSchema),
    400: responseSchema(BareErrorSchema),
  };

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
        params: requestSchema(PetBreedTypeParamsSchema),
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
        params: requestSchema(PetIdParamsSchema),
        querystring: requestSchema(SimilarPetsQuerySchema),
        response: {
          200: responseSchema(PetListEnvelopeSchema),
          400: responseSchema(BareErrorSchema),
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
        params: requestSchema(PetIdParamsSchema),
        response: {
          200: responseSchema(PetEnvelopeSchema),
          400: responseSchema(PetErrorSchema),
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
        params: requestSchema(PetIdParamsSchema),
        response: {
          200: responseSchema(RecordPetViewResponseSchema),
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
        body: requestSchema(CreatePetBodySchema),
        response: {
          201: responseSchema(PetEnvelopeSchema),
          500: responseSchema(PetErrorSchema),
          400: responseSchema(PetErrorSchema),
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
        params: requestSchema(PetIdParamsSchema),
        body: requestSchema(UpdatePetBodySchema),
        response: {
          200: responseSchema(PetEnvelopeSchema),
          400: responseSchema(PetErrorSchema),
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
        params: requestSchema(PetIdParamsSchema),
        body: requestSchema(UpdatePetStatusBodySchema),
        response: {
          200: responseSchema(PetEnvelopeSchema),
          400: responseSchema(PetErrorSchema),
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

  app.delete<{ Params: { id: string }; Body: DeletePetReason }>(
    '/api/v1/pets/:id',
    {
      config: { rateLimit: PETS_RATE_LIMITS.delete },
      schema: {
        tags: ['pets'],
        summary: 'Delete a pet listing',
        params: requestSchema(PetIdParamsSchema),
        // Keyed by content type so a bodiless DELETE, which carries no
        // Content-Type, skips body validation and stays valid; OPTIONAL_BODY
        // publishes it as optional.
        body: {
          content: { 'application/json': { schema: requestSchema(DeletePetBodySchema) } },
        },
        [OPTIONAL_BODY]: true,
        response: {
          200: responseSchema(DeletePetResponseSchema),
          400: responseSchema(PetErrorSchema),
        },
      },
      // Checks the body as sent, before ajv's type coercion would turn a
      // non-string reason into a string, and leaves the reason trimmed.
      preValidation: async (req, reply) => {
        const parsed = DeletePetReasonSchema.safeParse(req.body);
        if (!parsed.success) {
          return reply.code(400).send({
            success: false,
            error: parsed.error.issues[0]?.message ?? 'invalid body',
          });
        }
        req.body = parsed.data;
      },
    },
    async (req, reply) => {
      const reason = req.body?.reason || undefined;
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
        params: requestSchema(PetIdParamsSchema),
        body: requestSchema(AddPetImagesBodySchema),
        response: {
          200: responseSchema(PetImagesResponseSchema),
          400: responseSchema(PetErrorSchema),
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
        params: requestSchema(PetIdParamsSchema),
        querystring: requestSchema(RemovePetImageQuerySchema),
        response: {
          200: responseSchema(PetImagesResponseSchema),
          400: responseSchema(PetErrorSchema),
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
        body: requestSchema(BulkUpdatePetsBodySchema),
        response: {
          200: responseSchema(BulkUpdatePetsResponseSchema),
          400: responseSchema(PetErrorSchema),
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
      if (!BULK_PET_OPERATION_NAMES.includes(operation)) {
        return reply.code(400).send({
          success: false,
          error: `operation must be one of ${BULK_PET_OPERATION_NAMES.join(', ')}`,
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
        params: requestSchema(PetIdParamsSchema),
        response: {
          200: responseSchema(FavoriteStatusResponseSchema),
          400: responseSchema(PetErrorSchema),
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
        params: requestSchema(PetIdParamsSchema),
        response: {
          201: responseSchema(AddFavoriteResponseSchema),
          500: responseSchema(PetErrorSchema),
          400: responseSchema(PetErrorSchema),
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
        params: requestSchema(PetIdParamsSchema),
        response: {
          200: responseSchema(RemoveFavoriteResponseSchema),
          400: responseSchema(PetErrorSchema),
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
