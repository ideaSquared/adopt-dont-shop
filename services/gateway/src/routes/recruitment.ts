// REST → gRPC translation for foster and volunteer recruitment applications
// (#1920). No business logic or permission checks here: the rescue service
// gates each RPC (self-scoped submit, `foster.read` / `foster.update` /
// `rescues.update` scoped to the rescue) and validates the answers.
//
//   POST /api/v1/rescues/:rescueId/recruitment-applications      → SubmitRecruitmentApplication
//   GET  /api/v1/rescues/:rescueId/recruitment-applications      → ListRecruitmentApplications
//   GET  /api/v1/recruitment-applications/mine?rescueId=          → ListMyRecruitmentApplications
//   POST /api/v1/recruitment-applications/:applicationId/decision → DecideRecruitmentApplication
//   PUT  /api/v1/rescues/:rescueId/recruitment-acceptance        → SetRecruitmentAcceptance
//
// Responses use the `{ success, data }` envelope.

import type { FastifyInstance } from 'fastify';

import { RescueV1, type RecruitmentApplication } from '@adopt-dont-shop/proto';

import type { RescueClient } from '../grpc-clients/rescue-client.js';
import { handleGrpcError } from '../middleware/grpc-error.js';
import { buildMetadata } from '../middleware/metadata.js';

export type RecruitmentRoutesOptions = {
  client: RescueClient;
};

const KINDS = ['foster', 'volunteer'] as const;
const STATUSES = ['submitted', 'approved', 'declined', 'withdrawn'] as const;
const DECISIONS = ['approved', 'declined'] as const;

type Kind = (typeof KINDS)[number];
type Status = (typeof STATUSES)[number];
type Decision = (typeof DECISIONS)[number];

// A submission is a person writing about themselves: keep the burst small.
const SUBMIT_RATE_LIMIT = { max: 10, timeWindow: '1 hour' } as const;
const STAFF_RATE_LIMIT = { max: 60, timeWindow: '1 minute' } as const;
const READ_MINE_RATE_LIMIT = { max: 60, timeWindow: '1 minute' } as const;

const KIND_TO_PROTO: Record<Kind, RescueV1.RecruitmentKind> = {
  foster: RescueV1.RecruitmentKind.RECRUITMENT_KIND_FOSTER,
  volunteer: RescueV1.RecruitmentKind.RECRUITMENT_KIND_VOLUNTEER,
};

const STATUS_TO_PROTO: Record<Status, RescueV1.RecruitmentStatus> = {
  submitted: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_SUBMITTED,
  approved: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_APPROVED,
  declined: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_DECLINED,
  withdrawn: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_WITHDRAWN,
};

// The SPA reads lowercase tokens ('foster'), not the proto enum number.
const enumToken = (json: string, prefix: string): string => json.slice(prefix.length).toLowerCase();

const toView = (application: RecruitmentApplication | undefined) =>
  application && {
    applicationId: application.applicationId,
    rescueId: application.rescueId,
    userId: application.userId,
    kind: enumToken(RescueV1.recruitmentKindToJSON(application.kind), 'RECRUITMENT_KIND_'),
    status: enumToken(RescueV1.recruitmentStatusToJSON(application.status), 'RECRUITMENT_STATUS_'),
    answers: JSON.parse(application.answersJson) as unknown,
    decidedBy: application.decidedBy,
    decidedAt: application.decidedAt,
    decisionNote: application.decisionNote,
    createdAt: application.createdAt,
    updatedAt: application.updatedAt,
  };

const envelope = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: { type: 'object', additionalProperties: true },
  },
} as const;

const applicationListResponse = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: { type: 'array', items: { type: 'object', additionalProperties: true } },
  },
} as const;

const rescueIdParams = {
  type: 'object',
  properties: { rescueId: { type: 'string', maxLength: 100 } },
  required: ['rescueId'],
} as const;

export const registerRecruitmentRoutes = async (
  app: FastifyInstance,
  opts: RecruitmentRoutesOptions
): Promise<void> => {
  const { client } = opts;

  app.post<{
    Params: { rescueId: string };
    Body: { kind: Kind; answers: Record<string, unknown> };
  }>(
    '/api/v1/rescues/:rescueId/recruitment-applications',
    {
      config: { rateLimit: SUBMIT_RATE_LIMIT },
      schema: {
        tags: ['recruitment'],
        summary: 'Apply to foster or volunteer for a rescue',
        params: rescueIdParams,
        body: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: [...KINDS] },
            // Validated strictly by the rescue service; capped there too.
            answers: { type: 'object', additionalProperties: true },
          },
          required: ['kind', 'answers'],
        },
        response: { 201: envelope },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.submitRecruitmentApplication(
          {
            rescueId: req.params.rescueId,
            kind: KIND_TO_PROTO[req.body.kind],
            answersJson: JSON.stringify(req.body.answers),
          },
          buildMetadata(req)
        );
        return reply.code(201).send({ success: true, data: toView(res.application) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<{ Params: { rescueId: string }; Querystring: { kind?: Kind; status?: Status } }>(
    '/api/v1/rescues/:rescueId/recruitment-applications',
    {
      config: { rateLimit: STAFF_RATE_LIMIT },
      schema: {
        tags: ['recruitment'],
        summary: "List a rescue's foster and volunteer applications",
        params: rescueIdParams,
        querystring: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: [...KINDS] },
            status: { type: 'string', enum: [...STATUSES] },
          },
        },
        response: { 200: applicationListResponse },
      },
    },
    async (req, reply) => {
      const { kind, status } = req.query;
      try {
        const res = await client.listRecruitmentApplications(
          {
            rescueId: req.params.rescueId,
            kindFilter: kind
              ? KIND_TO_PROTO[kind]
              : RescueV1.RecruitmentKind.RECRUITMENT_KIND_UNSPECIFIED,
            statusFilter: status
              ? STATUS_TO_PROTO[status]
              : RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_UNSPECIFIED,
          },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: res.applications.map(toView) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<{ Querystring: { rescueId?: string } }>(
    '/api/v1/recruitment-applications/mine',
    {
      config: { rateLimit: READ_MINE_RATE_LIMIT },
      schema: {
        tags: ['recruitment'],
        summary: 'List my own foster and volunteer applications',
        querystring: {
          type: 'object',
          properties: { rescueId: { type: 'string', maxLength: 100 } },
        },
        response: { 200: applicationListResponse },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.listMyRecruitmentApplications(
          { rescueId: req.query.rescueId },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: res.applications.map(toView) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{
    Params: { applicationId: string };
    Body: { decision: Decision; note?: string };
  }>(
    '/api/v1/recruitment-applications/:applicationId/decision',
    {
      config: { rateLimit: STAFF_RATE_LIMIT },
      schema: {
        tags: ['recruitment'],
        summary: 'Approve or decline a foster or volunteer application',
        params: {
          type: 'object',
          properties: { applicationId: { type: 'string', maxLength: 100 } },
          required: ['applicationId'],
        },
        body: {
          type: 'object',
          properties: {
            decision: { type: 'string', enum: [...DECISIONS] },
            note: { type: 'string', maxLength: 500 },
          },
          required: ['decision'],
        },
        response: { 200: envelope },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.decideRecruitmentApplication(
          {
            applicationId: req.params.applicationId,
            decision: STATUS_TO_PROTO[req.body.decision],
            decisionNote: req.body.note,
          },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: toView(res.application) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.put<{
    Params: { rescueId: string };
    Body: { acceptsFosterApplications?: boolean; acceptsVolunteerApplications?: boolean };
  }>(
    '/api/v1/rescues/:rescueId/recruitment-acceptance',
    {
      config: { rateLimit: STAFF_RATE_LIMIT },
      schema: {
        tags: ['recruitment'],
        summary: 'Turn foster and volunteer applications on or off for a rescue',
        params: rescueIdParams,
        body: {
          type: 'object',
          properties: {
            acceptsFosterApplications: { type: 'boolean' },
            acceptsVolunteerApplications: { type: 'boolean' },
          },
        },
        response: { 200: envelope },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.setRecruitmentAcceptance(
          {
            rescueId: req.params.rescueId,
            acceptsFosterApplications: req.body.acceptsFosterApplications,
            acceptsVolunteerApplications: req.body.acceptsVolunteerApplications,
          },
          buildMetadata(req)
        );
        return reply.send({
          success: true,
          data: {
            acceptsFosterApplications: res.acceptsFosterApplications,
            acceptsVolunteerApplications: res.acceptsVolunteerApplications,
          },
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );
};
