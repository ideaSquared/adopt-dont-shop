// REST → gRPC translation for foster profiles and availability (#1923). No
// business logic or permission checks here: the rescue service gates each RPC
// (self-scoped get / update, `foster.read` scoped to the rescue for the list)
// and validates every value.
//
//   GET /api/v1/foster/profile   → GetMyFosterProfile    (?rescueId=)
//   PUT /api/v1/foster/profile   → UpdateMyFosterProfile (body carries rescueId)
//   GET /api/v1/foster/profiles  → ListFosterProfiles    (staff, filterable)
//
// Responses use the `{ success, data }` envelope.

import type { FastifyInstance } from 'fastify';

import { RescueV1, type FosterProfile } from '@adopt-dont-shop/proto';

import type { RescueClient } from '../grpc-clients/rescue-client.js';
import { handleGrpcError } from '../middleware/grpc-error.js';
import { buildMetadata } from '../middleware/metadata.js';

export type FosterProfileRoutesOptions = {
  client: RescueClient;
};

const STATUSES = ['available', 'paused'] as const;
type Status = (typeof STATUSES)[number];

const RATE_LIMIT = { max: 60, timeWindow: '1 minute' } as const;

const STATUS_TO_PROTO: Record<Status, RescueV1.FosterProfileStatus> = {
  available: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_AVAILABLE,
  paused: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_PAUSED,
};

// The SPA reads lowercase tokens ('available'), not the proto enum number.
const statusToken = (status: RescueV1.FosterProfileStatus): string =>
  RescueV1.fosterProfileStatusToJSON(status).slice('FOSTER_PROFILE_STATUS_'.length).toLowerCase();

const toView = (profile: FosterProfile | undefined) =>
  profile && {
    rescueId: profile.rescueId,
    userId: profile.userId,
    status: statusToken(profile.status),
    capacity: profile.capacity,
    species: profile.species,
    sizes: profile.sizes,
    availableFrom: profile.availableFrom,
    availableUntil: profile.availableUntil,
    notes: profile.notes,
    contactable: profile.contactable,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };

const envelope = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: { type: 'object', additionalProperties: true },
  },
} as const;

const stringList = {
  type: 'array',
  items: { type: 'string', maxLength: 50 },
  maxItems: 20,
} as const;

export const registerFosterProfileRoutes = async (
  app: FastifyInstance,
  opts: FosterProfileRoutesOptions
): Promise<void> => {
  const { client } = opts;

  app.get<{ Querystring: { rescueId: string } }>(
    '/api/v1/foster/profile',
    {
      config: { rateLimit: RATE_LIMIT },
      schema: {
        tags: ['foster'],
        summary: "Get the signed-in foster's own profile at a rescue",
        querystring: {
          type: 'object',
          properties: { rescueId: { type: 'string', maxLength: 100 } },
          required: ['rescueId'],
        },
        response: { 200: envelope },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.getMyFosterProfile(
          { rescueId: req.query.rescueId },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: toView(res.profile) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.put<{
    Body: {
      rescueId: string;
      status: Status;
      capacity: number;
      species: string[];
      sizes: string[];
      availableFrom?: string;
      availableUntil?: string;
      notes?: string;
      contactable: boolean;
    };
  }>(
    '/api/v1/foster/profile',
    {
      config: { rateLimit: RATE_LIMIT },
      schema: {
        tags: ['foster'],
        summary: "Set or pause the signed-in foster's availability at a rescue",
        body: {
          type: 'object',
          properties: {
            rescueId: { type: 'string', maxLength: 100 },
            status: { type: 'string', enum: [...STATUSES] },
            capacity: { type: 'integer' },
            species: stringList,
            sizes: stringList,
            availableFrom: { type: 'string', maxLength: 10 },
            availableUntil: { type: 'string', maxLength: 10 },
            notes: { type: 'string', maxLength: 500 },
            contactable: { type: 'boolean' },
          },
          required: ['rescueId', 'status', 'capacity', 'species', 'sizes', 'contactable'],
        },
        response: { 200: envelope },
      },
    },
    async (req, reply) => {
      const body = req.body;
      try {
        const res = await client.updateMyFosterProfile(
          {
            rescueId: body.rescueId,
            status: STATUS_TO_PROTO[body.status],
            capacity: body.capacity,
            species: body.species,
            sizes: body.sizes,
            availableFrom: body.availableFrom,
            availableUntil: body.availableUntil,
            notes: body.notes,
            contactable: body.contactable,
          },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: toView(res.profile) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<{
    Querystring: {
      rescueId: string;
      status?: Status;
      species?: string;
      size?: string;
      windowStart?: string;
      windowEnd?: string;
      withCapacity?: boolean;
    };
  }>(
    '/api/v1/foster/profiles',
    {
      config: { rateLimit: RATE_LIMIT },
      schema: {
        tags: ['foster'],
        summary: "List a rescue's foster profiles, filterable by species, size and date window",
        querystring: {
          type: 'object',
          properties: {
            rescueId: { type: 'string', maxLength: 100 },
            status: { type: 'string', enum: [...STATUSES] },
            species: { type: 'string', maxLength: 50 },
            size: { type: 'string', maxLength: 50 },
            windowStart: { type: 'string', maxLength: 10 },
            windowEnd: { type: 'string', maxLength: 10 },
            withCapacity: { type: 'boolean' },
          },
          required: ['rescueId'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: { type: 'array', items: { type: 'object', additionalProperties: true } },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const q = req.query;
      try {
        const res = await client.listFosterProfiles(
          {
            rescueId: q.rescueId,
            statusFilter: q.status
              ? STATUS_TO_PROTO[q.status]
              : RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_UNSPECIFIED,
            speciesFilter: q.species ?? '',
            sizeFilter: q.size ?? '',
            windowStart: q.windowStart,
            windowEnd: q.windowEnd,
            withCapacity: q.withCapacity ?? false,
          },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: res.profiles.map(toView) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );
};
