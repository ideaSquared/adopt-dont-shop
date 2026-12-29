// REST → gRPC translation for /api/v1/rescue/*.
//
// Phase 4.5 cutover: this Fastify plugin registers BEFORE the
// strangler-fig http-proxy catch-all, so Fastify's first-registered-
// wins prefix routing picks it for /api/v1/rescue/* requests before the
// catch-all sees them. Same shape as routes/pets.ts / routes/auth.ts.
//
// Route map (mirrors the monolith's existing /api/v1/rescue/* surface):
//
//   GET    /api/v1/rescue                    → RescueService.List
//   GET    /api/v1/rescue/:id                → RescueService.Get
//   POST   /api/v1/rescue                    → RescueService.Create
//   PATCH  /api/v1/rescue/:id                → RescueService.Update
//   POST   /api/v1/rescue/:id/verify         → RescueService.Verify
//   POST   /api/v1/rescue/:id/invitations    → RescueService.InviteStaff
//
// The Phase 2.5 authenticate middleware already populates x-user-*
// metadata; every RescueService RPC requires a principal.

import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';

import {
  RescueV1,
  type CreateApplicationQuestionRequest,
  type CreateRescueRequest,
  type InviteStaffRequest,
  type ListRescuesRequest,
  type ReorderApplicationQuestionsRequest,
  type UpdateApplicationQuestionRequest,
  type UpdateRescueRequest,
  type VerifyRescueRequest,
} from '@adopt-dont-shop/proto';

import type { RescueClient } from '../grpc-clients/rescue-client.js';
import { buildMetadata } from '../middleware/metadata.js';
import { handleGrpcError } from '../middleware/grpc-error.js';
import { parsePagination } from '../middleware/pagination.js';
import { donationUrlUpdateSchema, toValidationFailure, websiteSchema } from './rescue.schemas.js';

export type RescueRoutesOptions = {
  client: RescueClient;
};

// Shared rescue object schema (proto-JSON shape from RescueV1.*Response.toJSON).
const RESCUE_SCHEMA = {
  type: 'object',
  properties: {
    rescueId: { type: 'string' },
    name: { type: 'string' },
    email: { type: 'string' },
    phone: { type: 'string' },
    address: { type: 'string' },
    city: { type: 'string' },
    county: { type: 'string' },
    postcode: { type: 'string' },
    country: { type: 'string' },
    website: { type: 'string' },
    donationUrl: { type: 'string' },
    description: { type: 'string' },
    status: { type: 'string' },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
} as const;

// Per-route rate limits. Reads are public-ish (adopters browse rescues
// + pet listings render rescue details); writes / status transitions
// are admin/staff only.
const RESCUE_RATE_LIMITS = {
  list: { max: 60, timeWindow: '1 minute' },
  get: { max: 120, timeWindow: '1 minute' },
  create: { max: 10, timeWindow: '1 minute' },
  update: { max: 30, timeWindow: '1 minute' },
  verify: { max: 30, timeWindow: '1 minute' },
  inviteStaff: { max: 30, timeWindow: '1 minute' },
} as const;

type CreateRescueBody = Partial<CreateRescueRequest>;
// donationUrl may arrive as null ("remove the link"), which the gRPC type does not allow.
type UpdateRescueBody = Partial<Omit<UpdateRescueRequest, 'rescueId' | 'donationUrl'>> & {
  donationUrl?: string | null;
};
type VerifyBody = {
  toStatus?: string;
  verificationSource?: string;
  failureReason?: string;
};
type InviteStaffBody = {
  email?: string;
  title?: string;
  expiresInSeconds?: number;
};
type QuestionBody = {
  questionKey?: string;
  question_key?: string;
  category?: string;
  questionType?: string;
  question_type?: string;
  questionText?: string;
  question_text?: string;
  helpText?: string;
  help_text?: string;
  placeholder?: string;
  options?: string[];
  sortOrder?: number;
  displayOrder?: number;
  isRequired?: boolean;
  is_required?: boolean;
  // 'enquiry' | 'full'. Omitted defaults to 'full' (single-stage behaviour).
  stage?: string;
};

// PUT body — every field is optional (partial update); only the supplied
// ones are written by the service. isEnabled powers the enable/disable
// toggle the SPA sends on its own.
type UpdateQuestionBody = {
  category?: string;
  questionType?: string;
  question_type?: string;
  questionText?: string;
  question_text?: string;
  helpText?: string;
  help_text?: string;
  placeholder?: string;
  options?: string[];
  sortOrder?: number;
  displayOrder?: number;
  isRequired?: boolean;
  is_required?: boolean;
  isEnabled?: boolean;
  is_enabled?: boolean;
  stage?: string;
};

// PATCH reorder body. The SPA sends `{ questions: [{ questionId,
// displayOrder }] }`; a plain ordered id list (`questionIds` / `orderedIds`)
// is accepted too. The desired final order is derived from displayOrder.
type ReorderQuestionEntry = {
  questionId?: string;
  question_id?: string;
  displayOrder?: number;
  display_order?: number;
};
type ReorderQuestionsBody = {
  questions?: ReorderQuestionEntry[];
  questionIds?: string[];
  orderedIds?: string[];
};

export const registerRescueRoutes = async (
  app: FastifyInstance,
  opts: RescueRoutesOptions
): Promise<void> => {
  const { client } = opts;

  await app.register(rateLimit, { global: false });

  app.get(
    '/api/v1/rescue',
    {
      config: { rateLimit: RESCUE_RATE_LIMITS.list },
      schema: {
        tags: ['rescue'],
        summary: 'List rescues',
        querystring: {
          type: 'object',
          properties: {
            cursor: { type: 'string' },
            limit: { type: 'string' },
            status: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              rescues: { type: 'array', items: RESCUE_SCHEMA },
              nextCursor: { type: 'string' },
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
      const pagination = parsePagination(query, { limit: 0 });
      if (!pagination.ok) {
        return reply.code(400).send({ error: pagination.error });
      }
      const grpcReq: ListRescuesRequest = {
        cursor: query.cursor,
        limit: pagination.limit,
        statusFilter: parseStatus(query.status),
      };
      try {
        const res = await client.list(grpcReq, buildMetadata(req));
        return reply.send(RescueV1.ListRescuesResponse.toJSON(res));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/rescue/:id',
    {
      config: { rateLimit: RESCUE_RATE_LIMITS.get },
      schema: {
        tags: ['rescue'],
        summary: 'Get a rescue by ID',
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
              rescue: RESCUE_SCHEMA,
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
        const res = await client.get({ rescueId: req.params.id }, buildMetadata(req));
        return reply.send(RescueV1.GetRescueResponse.toJSON(res));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post(
    '/api/v1/rescue',
    {
      config: { rateLimit: RESCUE_RATE_LIMITS.create },
      schema: {
        tags: ['rescue'],
        summary: 'Create a rescue',
        body: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            email: { type: 'string' },
            phone: { type: 'string' },
            address: { type: 'string' },
            city: { type: 'string' },
            county: { type: 'string' },
            postcode: { type: 'string' },
            country: { type: 'string' },
            website: { type: 'string' },
            description: { type: 'string' },
            mission: { type: 'string' },
            companiesHouseNumber: { type: 'string' },
            charityRegistrationNumber: { type: 'string' },
            contactPerson: { type: 'string' },
            contactTitle: { type: 'string' },
            contactEmail: { type: 'string' },
            contactPhone: { type: 'string' },
          },
        },
        response: {
          201: {
            type: 'object',
            properties: {
              rescue: RESCUE_SCHEMA,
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
      const body = (req.body ?? {}) as CreateRescueBody;
      if (body.website !== undefined) {
        const parsedWebsite = websiteSchema.safeParse(body.website);
        if (!parsedWebsite.success) {
          return reply.code(400).send(toValidationFailure(parsedWebsite.error));
        }
      }
      const grpcReq: CreateRescueRequest = {
        name: body.name ?? '',
        email: body.email ?? '',
        phone: body.phone,
        address: body.address ?? '',
        city: body.city ?? '',
        county: body.county,
        postcode: body.postcode ?? '',
        country: body.country,
        website: body.website,
        description: body.description,
        mission: body.mission,
        companiesHouseNumber: body.companiesHouseNumber,
        charityRegistrationNumber: body.charityRegistrationNumber,
        contactPerson: body.contactPerson ?? '',
        contactTitle: body.contactTitle,
        contactEmail: body.contactEmail,
        contactPhone: body.contactPhone,
      };
      try {
        const res = await client.create(grpcReq, buildMetadata(req));
        return reply.code(201).send(RescueV1.CreateRescueResponse.toJSON(res));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/rescue/:id',
    {
      config: { rateLimit: RESCUE_RATE_LIMITS.update },
      schema: {
        tags: ['rescue'],
        summary: 'Update a rescue',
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
            name: { type: 'string' },
            email: { type: 'string' },
            phone: { type: 'string' },
            address: { type: 'string' },
            city: { type: 'string' },
            county: { type: 'string' },
            postcode: { type: 'string' },
            country: { type: 'string' },
            website: { type: 'string' },
            donationUrl: { type: 'string', nullable: true },
            description: { type: 'string' },
            mission: { type: 'string' },
            contactPerson: { type: 'string' },
            contactTitle: { type: 'string' },
            contactEmail: { type: 'string' },
            contactPhone: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              rescue: RESCUE_SCHEMA,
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
      const body = (req.body ?? {}) as UpdateRescueBody;
      if (body.website !== undefined) {
        const parsedWebsite = websiteSchema.safeParse(body.website);
        if (!parsedWebsite.success) {
          return reply.code(400).send(toValidationFailure(parsedWebsite.error));
        }
      }
      const parsedDonationUrl =
        body.donationUrl === undefined
          ? undefined
          : donationUrlUpdateSchema.safeParse(body.donationUrl);
      if (parsedDonationUrl && !parsedDonationUrl.success) {
        return reply.code(400).send(toValidationFailure(parsedDonationUrl.error));
      }
      // Map only the documented editable fields (mirrors the create route
      // above). Never spread the raw body: a bare `...body` forwards
      // undeclared UpdateRescueRequest fields the route schema doesn't list
      // (e.g. settingsJson, expectedVersion) straight to the service — an
      // implicit, undocumented write surface (ADS-1206).
      const grpcReq: UpdateRescueRequest = {
        rescueId: req.params.id,
        name: body.name,
        phone: body.phone,
        address: body.address,
        city: body.city,
        county: body.county,
        postcode: body.postcode,
        country: body.country,
        website: body.website,
        donationUrl: parsedDonationUrl?.data,
        description: body.description,
        mission: body.mission,
        contactPerson: body.contactPerson,
        contactTitle: body.contactTitle,
        contactEmail: body.contactEmail,
        contactPhone: body.contactPhone,
      };
      try {
        const res = await client.update(grpcReq, buildMetadata(req));
        return reply.send(RescueV1.UpdateRescueResponse.toJSON(res));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/rescue/:id/verify',
    {
      config: { rateLimit: RESCUE_RATE_LIMITS.verify },
      schema: {
        tags: ['rescue'],
        summary: 'Verify a rescue',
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
            verificationSource: { type: 'string' },
            failureReason: { type: 'string' },
          },
          required: ['toStatus'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              rescue: RESCUE_SCHEMA,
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
      const body = (req.body ?? {}) as VerifyBody;
      const grpcReq: VerifyRescueRequest = {
        rescueId: req.params.id,
        toStatus: parseStatus(body.toStatus),
        verificationSource: parseVerificationSource(body.verificationSource),
        failureReason: body.failureReason,
      };
      try {
        const res = await client.verify(grpcReq, buildMetadata(req));
        return reply.send(RescueV1.VerifyRescueResponse.toJSON(res));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/rescue/:id/invitations',
    {
      config: { rateLimit: RESCUE_RATE_LIMITS.inviteStaff },
      schema: {
        tags: ['rescue'],
        summary: 'Invite staff to a rescue',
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
            email: { type: 'string' },
            title: { type: 'string' },
            expiresInSeconds: { type: 'number' },
          },
          required: ['email'],
        },
        response: {
          201: {
            type: 'object',
            properties: {
              invitation: { type: 'object', additionalProperties: true },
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
      const body = (req.body ?? {}) as InviteStaffBody;
      const grpcReq: InviteStaffRequest = {
        rescueId: req.params.id,
        email: body.email ?? '',
        title: body.title,
        expiresInSeconds: body.expiresInSeconds,
      };
      try {
        const res = await client.inviteStaff(grpcReq, buildMetadata(req));
        // The one-time token is for the invitee only; it reaches them by email.
        return reply.code(201).send({
          invitation: res.invitation && RescueV1.Invitation.toJSON(res.invitation),
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // --- Application questions -------------------------------------------
  // NOTE the PLURAL `/api/v1/rescues/:rescueId/questions` prefix — the
  // monolith's questionnaire-builder surface lived there and the SPA
  // addresses it that way (distinct from the singular /api/v1/rescue/*
  // CRUD above).

  app.get<{ Params: { rescueId: string } }>(
    '/api/v1/rescues/:rescueId/questions',
    {
      config: { rateLimit: RESCUE_RATE_LIMITS.get },
      schema: {
        tags: ['rescue'],
        summary: 'List application questions for a rescue',
        params: {
          type: 'object',
          properties: {
            rescueId: { type: 'string' },
          },
          required: ['rescueId'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    questionId: { type: 'string' },
                    questionKey: { type: 'string' },
                    scope: { type: 'string' },
                    category: { type: 'string' },
                    questionType: { type: 'string' },
                    questionText: { type: 'string' },
                    helpText: { type: 'string' },
                    placeholder: { type: 'string' },
                    options: { type: 'array', items: { type: 'string' } },
                    isRequired: { type: 'boolean' },
                    isEnabled: { type: 'boolean' },
                    displayOrder: { type: 'number' },
                    stage: { type: 'string' },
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
      try {
        const res = await client.listApplicationQuestions(
          { rescueId: req.params.rescueId },
          buildMetadata(req)
        );
        return reply.send({
          success: true,
          data: res.questions.map(q => RescueV1.ApplicationQuestion.toJSON(q)),
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { rescueId: string } }>(
    '/api/v1/rescues/:rescueId/questions',
    {
      config: { rateLimit: RESCUE_RATE_LIMITS.update },
      schema: {
        tags: ['rescue'],
        summary: 'Create an application question for a rescue',
        params: {
          type: 'object',
          properties: {
            rescueId: { type: 'string' },
          },
          required: ['rescueId'],
        },
        body: {
          type: 'object',
          properties: {
            questionKey: { type: 'string' },
            category: { type: 'string' },
            questionType: { type: 'string' },
            questionText: { type: 'string' },
            helpText: { type: 'string' },
            placeholder: { type: 'string' },
            options: { type: 'array', items: { type: 'string' } },
            displayOrder: { type: 'number' },
            isRequired: { type: 'boolean' },
            stage: { type: 'string' },
          },
          required: ['questionKey', 'category', 'questionType', 'questionText'],
        },
        response: {
          201: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              question: {
                type: 'object',
                properties: {
                  questionId: { type: 'string' },
                  questionKey: { type: 'string' },
                  category: { type: 'string' },
                  questionType: { type: 'string' },
                  questionText: { type: 'string' },
                  stage: { type: 'string' },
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
      const body = (req.body ?? {}) as QuestionBody;
      const grpcReq: CreateApplicationQuestionRequest = {
        rescueId: req.params.rescueId,
        questionKey: body.questionKey ?? body.question_key ?? '',
        category: body.category ?? '',
        questionType: body.questionType ?? body.question_type ?? '',
        questionText: body.questionText ?? body.question_text ?? '',
        helpText: body.helpText ?? body.help_text,
        placeholder: body.placeholder,
        options: Array.isArray(body.options) ? body.options : [],
        displayOrder:
          typeof body.sortOrder === 'number'
            ? body.sortOrder
            : typeof body.displayOrder === 'number'
              ? body.displayOrder
              : 0,
        isRequired: Boolean(body.isRequired ?? body.is_required ?? false),
        stage: body.stage,
      };
      try {
        const res = await client.createApplicationQuestion(grpcReq, buildMetadata(req));
        return reply.code(201).send({
          success: true,
          question: res.question ? RescueV1.ApplicationQuestion.toJSON(res.question) : null,
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.patch<{ Params: { rescueId: string } }>(
    '/api/v1/rescues/:rescueId/questions/reorder',
    {
      config: { rateLimit: RESCUE_RATE_LIMITS.update },
      schema: {
        tags: ['rescue'],
        summary: 'Reorder a rescue application questions',
        params: {
          type: 'object',
          properties: {
            rescueId: { type: 'string' },
          },
          required: ['rescueId'],
        },
        body: {
          type: 'object',
          properties: {
            questions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  questionId: { type: 'string' },
                  displayOrder: { type: 'number' },
                },
              },
            },
            questionIds: { type: 'array', items: { type: 'string' } },
            orderedIds: { type: 'array', items: { type: 'string' } },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    questionId: { type: 'string' },
                    displayOrder: { type: 'number' },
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
      const body = (req.body ?? {}) as ReorderQuestionsBody;
      const grpcReq: ReorderApplicationQuestionsRequest = {
        rescueId: req.params.rescueId,
        questionIds: deriveOrderedQuestionIds(body),
      };
      try {
        const res = await client.reorderApplicationQuestions(grpcReq, buildMetadata(req));
        return reply.send({
          success: true,
          data: res.questions.map(q => RescueV1.ApplicationQuestion.toJSON(q)),
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.put<{ Params: { rescueId: string; questionId: string } }>(
    '/api/v1/rescues/:rescueId/questions/:questionId',
    {
      config: { rateLimit: RESCUE_RATE_LIMITS.update },
      schema: {
        tags: ['rescue'],
        summary: 'Update an application question for a rescue',
        params: {
          type: 'object',
          properties: {
            rescueId: { type: 'string' },
            questionId: { type: 'string' },
          },
          required: ['rescueId', 'questionId'],
        },
        body: {
          type: 'object',
          properties: {
            category: { type: 'string' },
            questionType: { type: 'string' },
            questionText: { type: 'string' },
            helpText: { type: 'string' },
            placeholder: { type: 'string' },
            options: { type: 'array', items: { type: 'string' } },
            displayOrder: { type: 'number' },
            isRequired: { type: 'boolean' },
            isEnabled: { type: 'boolean' },
            stage: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              question: {
                type: 'object',
                properties: {
                  questionId: { type: 'string' },
                  questionKey: { type: 'string' },
                  category: { type: 'string' },
                  questionType: { type: 'string' },
                  questionText: { type: 'string' },
                  stage: { type: 'string' },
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
      const body = (req.body ?? {}) as UpdateQuestionBody;
      const displayOrder =
        typeof body.sortOrder === 'number'
          ? body.sortOrder
          : typeof body.displayOrder === 'number'
            ? body.displayOrder
            : undefined;
      const isRequired =
        typeof body.isRequired === 'boolean'
          ? body.isRequired
          : typeof body.is_required === 'boolean'
            ? body.is_required
            : undefined;
      const isEnabled =
        typeof body.isEnabled === 'boolean'
          ? body.isEnabled
          : typeof body.is_enabled === 'boolean'
            ? body.is_enabled
            : undefined;
      const grpcReq: UpdateApplicationQuestionRequest = {
        questionId: req.params.questionId,
        category: body.category,
        questionType: body.questionType ?? body.question_type,
        questionText: body.questionText ?? body.question_text,
        helpText: body.helpText ?? body.help_text,
        placeholder: body.placeholder,
        options: Array.isArray(body.options) ? body.options : [],
        displayOrder,
        isRequired,
        isEnabled,
        stage: body.stage,
      };
      try {
        const res = await client.updateApplicationQuestion(grpcReq, buildMetadata(req));
        return reply.send({
          success: true,
          question: res.question ? RescueV1.ApplicationQuestion.toJSON(res.question) : null,
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.delete<{ Params: { rescueId: string; questionId: string } }>(
    '/api/v1/rescues/:rescueId/questions/:questionId',
    {
      config: { rateLimit: RESCUE_RATE_LIMITS.update },
      schema: {
        tags: ['rescue'],
        summary: 'Delete an application question',
        params: {
          type: 'object',
          properties: {
            rescueId: { type: 'string' },
            questionId: { type: 'string' },
          },
          required: ['rescueId', 'questionId'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              deleted: { type: 'boolean' },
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
        const res = await client.deleteApplicationQuestion(
          { questionId: req.params.questionId },
          buildMetadata(req)
        );
        return reply.send({ success: true, deleted: res.deleted });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );
};

// --- Helpers ---------------------------------------------------------

// Derive the ordered question-id list the service expects from whichever
// reorder body shape the caller sent. A plain id array (questionIds /
// orderedIds) is already ordered; the SPA's `{ questions: [{ questionId,
// displayOrder }] }` encodes the desired order in displayOrder, so sort by it.
function deriveOrderedQuestionIds(body: ReorderQuestionsBody): string[] {
  if (Array.isArray(body.questionIds)) {
    return body.questionIds;
  }
  if (Array.isArray(body.orderedIds)) {
    return body.orderedIds;
  }
  if (Array.isArray(body.questions)) {
    return [...body.questions]
      .map(entry => ({
        questionId: entry.questionId ?? entry.question_id ?? '',
        displayOrder:
          typeof entry.displayOrder === 'number'
            ? entry.displayOrder
            : typeof entry.display_order === 'number'
              ? entry.display_order
              : 0,
      }))
      .sort((a, b) => a.displayOrder - b.displayOrder)
      .map(entry => entry.questionId)
      .filter(id => id.length > 0);
  }
  return [];
}

// parseStatus accepts the canonical DB string ('verified', 'pending')
// AND the SCREAMING proto form ('RESCUE_STATUS_VERIFIED'). Unknown
// coerces to UNSPECIFIED so the service's own INVALID_ARGUMENT guard
// produces a clean 400.
function parseStatus(raw: string | undefined): RescueV1.RescueStatus {
  if (!raw) {
    return RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED;
  }
  const upper = `RESCUE_STATUS_${raw.toUpperCase()}`;
  const candidate = Object.values(RescueV1.RescueStatus).includes(upper as never) ? upper : raw;
  const out = RescueV1.rescueStatusFromJSON(candidate);
  return out === RescueV1.RescueStatus.UNRECOGNIZED
    ? RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED
    : out;
}

function parseVerificationSource(
  raw: string | undefined
): RescueV1.RescueVerificationSource | undefined {
  if (!raw) {
    return undefined;
  }
  const upper = `RESCUE_VERIFICATION_SOURCE_${raw.toUpperCase()}`;
  const candidate = Object.values(RescueV1.RescueVerificationSource).includes(upper as never)
    ? upper
    : raw;
  const out = RescueV1.rescueVerificationSourceFromJSON(candidate);
  return out === RescueV1.RescueVerificationSource.UNRECOGNIZED
    ? RescueV1.RescueVerificationSource.RESCUE_VERIFICATION_SOURCE_UNSPECIFIED
    : out;
}
