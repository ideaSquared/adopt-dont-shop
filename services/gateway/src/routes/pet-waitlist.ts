// REST → gRPC translation for the per-pet application cap and waitlist (issues #1916, #1919).
//
//   GET    /api/v1/pets/:id/application-capacity → GetPetApplicationCapacity (public)
//   POST   /api/v1/pets/:id/waitlist             → JoinWaitlist
//   DELETE /api/v1/pets/:id/waitlist             → LeaveWaitlist
//   GET    /api/v1/pets/:id/waitlist/me          → GetMyWaitlistPosition
//   GET    /api/v1/pets/:id/waitlist             → ListWaitlist (rescue staff)
//
// No business logic and no authorisation here: the cap, the queue rules and the
// applications.read gate live in the applications service handlers. Refusals arrive as
// FAILED_PRECONDITION, which handleGrpcError maps to 409. Adopter-facing responses never carry
// user ids or counts; only the staff list does.

import type { FastifyInstance } from 'fastify';

import { ApplicationsV1 } from '@adopt-dont-shop/proto';

import type { ApplicationsClient } from '../grpc-clients/applications-client.js';
import { handleGrpcError } from '../middleware/grpc-error.js';
import { buildMetadata } from '../middleware/metadata.js';

export type PetWaitlistRoutesOptions = {
  client: ApplicationsClient;
};

const RL_WRITE = { max: 30, timeWindow: '1 minute' } as const;
const RL_READ = { max: 120, timeWindow: '1 minute' } as const;

type PetParams = { Params: { id: string } };

const PARAMS_SCHEMA = {
  type: 'object',
  properties: { id: { type: 'string', minLength: 1, maxLength: 100 } },
  required: ['id'],
} as const;

const W = ApplicationsV1.WaitlistEntryStatus;

const STATUS_TOKEN: ReadonlyMap<number, string> = new Map([
  [W.WAITLIST_ENTRY_STATUS_WAITING, 'waiting'],
  [W.WAITLIST_ENTRY_STATUS_INVITED, 'invited'],
  [W.WAITLIST_ENTRY_STATUS_CONVERTED, 'converted'],
  [W.WAITLIST_ENTRY_STATUS_LEFT, 'left'],
  [W.WAITLIST_ENTRY_STATUS_EXPIRED, 'expired'],
]);

const ENTRY_PROPERTIES = {
  entry_id: { type: 'string' },
  pet_id: { type: 'string' },
  status: { type: 'string' },
  created_at: { type: 'string' },
  invited_at: { type: ['string', 'null'] },
  invite_expires_at: { type: ['string', 'null'] },
} as const;

const ENTRY_SCHEMA = { type: 'object', properties: ENTRY_PROPERTIES } as const;

const STAFF_ENTRY_SCHEMA = {
  type: 'object',
  properties: { ...ENTRY_PROPERTIES, user_id: { type: 'string' } },
} as const;

// The proto package index does not re-export the waitlist message types, so use the namespace.
const entryToView = (e: ApplicationsV1.WaitlistEntry) => ({
  entry_id: e.entryId,
  pet_id: e.petId,
  status: STATUS_TOKEN.get(e.status) ?? 'waiting',
  created_at: e.createdAt,
  invited_at: e.invitedAt ?? null,
  invite_expires_at: e.inviteExpiresAt ?? null,
});

export function registerPetWaitlistRoutes(
  app: FastifyInstance,
  opts: PetWaitlistRoutesOptions
): void {
  const { client } = opts;

  app.get<PetParams>(
    '/api/v1/pets/:id/application-capacity',
    {
      config: { public: true, rateLimit: RL_READ },
      schema: {
        tags: ['pets'],
        summary: 'Whether a pet has stopped accepting applications',
        params: PARAMS_SCHEMA,
        response: {
          200: {
            type: 'object',
            properties: { applications_paused: { type: 'boolean' } },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.getPetApplicationCapacity(
          { petId: req.params.id },
          buildMetadata(req)
        );
        return reply.send({ applications_paused: res.applicationsPaused });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<PetParams>(
    '/api/v1/pets/:id/waitlist',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['pets'],
        summary: 'Join the waitlist for a pet at its application cap',
        params: PARAMS_SCHEMA,
        response: {
          201: {
            type: 'object',
            properties: { entry: ENTRY_SCHEMA, position: { type: 'integer' } },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.joinWaitlist({ petId: req.params.id }, buildMetadata(req));
        return reply.code(201).send({
          entry: res.entry ? entryToView(res.entry) : null,
          position: res.position,
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.delete<PetParams>(
    '/api/v1/pets/:id/waitlist',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['pets'],
        summary: 'Leave the waitlist for a pet',
        params: PARAMS_SCHEMA,
      },
    },
    async (req, reply) => {
      try {
        await client.leaveWaitlist({ petId: req.params.id }, buildMetadata(req));
        return reply.code(204).send();
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<PetParams>(
    '/api/v1/pets/:id/waitlist/me',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['pets'],
        summary: "The caller's own waitlist entry and position for a pet",
        params: PARAMS_SCHEMA,
        response: {
          200: {
            type: 'object',
            properties: {
              entry: { ...ENTRY_SCHEMA, nullable: true },
              position: { type: 'integer' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.getMyWaitlistPosition(
          { petId: req.params.id },
          buildMetadata(req)
        );
        return reply.send({
          entry: res.entry ? entryToView(res.entry) : null,
          position: res.entry ? res.position : 0,
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<PetParams>(
    '/api/v1/pets/:id/waitlist',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['pets'],
        summary: "List a pet's active waitlist entries (rescue staff)",
        params: PARAMS_SCHEMA,
        response: {
          200: {
            type: 'object',
            properties: {
              entries: { type: 'array', items: STAFF_ENTRY_SCHEMA },
              open_application_count: { type: 'integer' },
              max_open_applications: { type: ['integer', 'null'] },
              waitlist_length: { type: 'integer' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.listWaitlist({ petId: req.params.id }, buildMetadata(req));
        return reply.send({
          entries: res.entries.map(e => ({ ...entryToView(e), user_id: e.userId })),
          open_application_count: res.openApplicationCount,
          max_open_applications: res.maxOpenApplications ?? null,
          waitlist_length: res.entries.length,
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );
}
