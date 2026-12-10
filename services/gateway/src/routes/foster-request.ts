// REST → gRPC translation for placement request broadcasts (#1925). No business logic or
// permission checks here: the rescue service gates each RPC (`foster.request.send` scoped to the
// rescue for staff; only a recipient may answer) and validates every value.
//
//   POST /api/v1/foster/requests                    → CreateFosterRequest
//   GET  /api/v1/foster/requests                    → ListFosterRequests (staff, ?rescueId=)
//   GET  /api/v1/foster/requests/:requestId         → GetFosterRequest (staff or a recipient)
//   POST /api/v1/foster/requests/:requestId/respond → RespondToFosterRequest (a recipient)
//   POST /api/v1/foster/requests/:requestId/close   → CloseFosterRequest (staff)
//
// Responses use the `{ success, data }` envelope.

import type { FastifyInstance } from 'fastify';

import { RescueV1, type FosterRequest, type FosterRequestResponse } from '@adopt-dont-shop/proto';

import type { RescueClient } from '../grpc-clients/rescue-client.js';
import { handleGrpcError } from '../middleware/grpc-error.js';
import { buildMetadata } from '../middleware/metadata.js';

export type FosterRequestRoutesOptions = {
  client: RescueClient;
};

const STATUSES = ['open', 'filled', 'cancelled'] as const;
type Status = (typeof STATUSES)[number];
const CLOSE_STATUSES = ['filled', 'cancelled'] as const;
type CloseStatus = (typeof CLOSE_STATUSES)[number];
const ANSWERS = ['can_take', 'cannot'] as const;
type Answer = (typeof ANSWERS)[number];

const RATE_LIMIT = { max: 60, timeWindow: '1 minute' } as const;

const STATUS_TO_PROTO: Record<Status, RescueV1.FosterRequestStatus> = {
  open: RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_OPEN,
  filled: RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_FILLED,
  cancelled: RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_CANCELLED,
};

const ANSWER_TO_PROTO: Record<Answer, RescueV1.FosterRequestAnswer> = {
  can_take: RescueV1.FosterRequestAnswer.FOSTER_REQUEST_ANSWER_CAN_TAKE,
  cannot: RescueV1.FosterRequestAnswer.FOSTER_REQUEST_ANSWER_CANNOT,
};

// The SPA reads lowercase tokens ('can_take'), not the proto enum number.
const statusToken = (status: RescueV1.FosterRequestStatus): string =>
  RescueV1.fosterRequestStatusToJSON(status).slice('FOSTER_REQUEST_STATUS_'.length).toLowerCase();
const answerToken = (answer: RescueV1.FosterRequestAnswer): string =>
  RescueV1.fosterRequestAnswerToJSON(answer).slice('FOSTER_REQUEST_ANSWER_'.length).toLowerCase();

const responseView = (response: FosterRequestResponse) => ({
  requestId: response.requestId,
  userId: response.userId,
  answer: answerToken(response.answer),
  note: response.note,
  respondedAt: response.respondedAt,
});

const requestView = (request: FosterRequest | undefined) =>
  request && {
    requestId: request.requestId,
    rescueId: request.rescueId,
    petId: request.petId,
    message: request.message,
    species: request.species,
    size: request.size,
    neededBy: request.neededBy,
    status: statusToken(request.status),
    createdBy: request.createdBy,
    createdAt: request.createdAt,
    closedAt: request.closedAt,
    recipientCount: request.recipientCount,
    responses: request.responses.map(responseView),
  };

const envelope = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: { type: 'object', additionalProperties: true },
  },
} as const;

const requestIdParams = {
  type: 'object',
  properties: { requestId: { type: 'string', maxLength: 100 } },
  required: ['requestId'],
} as const;

export const registerFosterRequestRoutes = async (
  app: FastifyInstance,
  opts: FosterRequestRoutesOptions
): Promise<void> => {
  const { client } = opts;

  app.post<{ Body: { rescueId: string; petId: string; message: string; neededBy: string } }>(
    '/api/v1/foster/requests',
    {
      config: { rateLimit: RATE_LIMIT },
      schema: {
        tags: ['foster'],
        summary: "Ask the rescue's matching fosters who can take an animal",
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            rescueId: { type: 'string', maxLength: 100 },
            petId: { type: 'string', maxLength: 100 },
            message: { type: 'string', maxLength: 1000 },
            neededBy: { type: 'string', maxLength: 10 },
          },
          required: ['rescueId', 'petId', 'message', 'neededBy'],
        },
        response: { 201: envelope },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.createFosterRequest(req.body, buildMetadata(req));
        return reply.code(201).send({ success: true, data: requestView(res.request) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<{ Querystring: { rescueId: string; status?: Status } }>(
    '/api/v1/foster/requests',
    {
      config: { rateLimit: RATE_LIMIT },
      schema: {
        tags: ['foster'],
        summary: "List a rescue's placement requests with their replies, newest first",
        querystring: {
          type: 'object',
          properties: {
            rescueId: { type: 'string', maxLength: 100 },
            status: { type: 'string', enum: [...STATUSES] },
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
      const { rescueId, status } = req.query;
      try {
        const res = await client.listFosterRequests(
          {
            rescueId,
            statusFilter: status
              ? STATUS_TO_PROTO[status]
              : RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_UNSPECIFIED,
          },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: res.requests.map(requestView) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<{ Params: { requestId: string } }>(
    '/api/v1/foster/requests/:requestId',
    {
      config: { rateLimit: RATE_LIMIT },
      schema: {
        tags: ['foster'],
        summary: 'Get a placement request (staff see every reply, a recipient only their own)',
        params: requestIdParams,
        response: { 200: envelope },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.getFosterRequest(
          { requestId: req.params.requestId },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: requestView(res.request) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { requestId: string }; Body: { answer: Answer; note?: string } }>(
    '/api/v1/foster/requests/:requestId/respond',
    {
      config: { rateLimit: RATE_LIMIT },
      schema: {
        tags: ['foster'],
        summary: 'Answer a placement request you were sent',
        params: requestIdParams,
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            answer: { type: 'string', enum: [...ANSWERS] },
            note: { type: 'string', maxLength: 500 },
          },
          required: ['answer'],
        },
        response: { 200: envelope },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.respondToFosterRequest(
          {
            requestId: req.params.requestId,
            answer: ANSWER_TO_PROTO[req.body.answer],
            note: req.body.note,
          },
          buildMetadata(req)
        );
        return reply.send({
          success: true,
          data: res.response && responseView(res.response),
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { requestId: string }; Body: { status: CloseStatus } }>(
    '/api/v1/foster/requests/:requestId/close',
    {
      config: { rateLimit: RATE_LIMIT },
      schema: {
        tags: ['foster'],
        summary: 'Close an open placement request as filled or cancelled',
        params: requestIdParams,
        body: {
          type: 'object',
          additionalProperties: false,
          properties: { status: { type: 'string', enum: [...CLOSE_STATUSES] } },
          required: ['status'],
        },
        response: { 200: envelope },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.closeFosterRequest(
          { requestId: req.params.requestId, status: STATUS_TO_PROTO[req.body.status] },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: requestView(res.request) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );
};
