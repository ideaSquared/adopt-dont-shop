// REST → gRPC translation for /api/v1/applications/*.
//
// Same shape as routes/moderation.ts (#929) / routes/matching.ts (#923)
// — registers BEFORE the /api/* 404 handler so first-registered-wins
// prefix routing picks it off.
//
// Two layers (ADR 0002, Stage B):
//
//   Frontend contract (what lib.applications calls) — responses use the
//   collapsed view shape (applications-view.ts) in a `{ data }` envelope:
//   POST   /api/v1/applications              → StartDraft+SaveDraftAnswers+SubmitDraft
//   PUT    /api/v1/applications/:id          → Get(version)+SaveDraftAnswers (edit)
//   PATCH  /api/v1/applications/:id/status   → Approve | Reject | Withdraw
//   PUT    /api/v1/applications/:id/withdraw → Withdraw
//   GET    /api/v1/applications/stats        → GetStats (collapsed counts)
//   GET    /api/v1/applications              → List  (drafts filtered)
//   GET    /api/v1/applications/:id          → Get   (draft → 404)
//
//   Service-shaped routes (granular RPCs for rescue-staff / internal
//   callers) — responses are raw proto-JSON:
//   PATCH  /:id/answers, POST /:id/submit, POST /:id/review,
//   POST /:id/home-visit/{schedule,complete}, POST /:id/{approve,reject,
//   withdraw,adopt}.
//
// Authz lives in the service handlers; the gateway stamps x-user-*
// metadata via the authenticate middleware. These routes register
// whenever the applications service client is wired — see server.ts.

import rateLimit from '@fastify/rate-limit';
import type { Metadata } from '@grpc/grpc-js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import {
  ApplicationsV1,
  PetsV1,
  type Application,
  type AdopterCheckIn,
  type CheckInSettings,
  type RescueCheckIn,
  type ApproveRequest,
  type GetApplicantProfileResponse,
  type CompleteHomeVisitRequest,
  type ListApplicationsRequest,
  type Pet,
  type RejectRequest,
  type Rescue,
  type SaveDraftAnswersRequest,
  type ScheduleHomeVisitRequest,
  type StartReviewRequest,
  type SubmitDraftRequest,
  type UpdateHomeVisitRequest,
  type UpdateLandlordConsentRequest,
  type UpdateReferenceCheckRequest,
  type VisitSlot,
  type WithdrawRequest,
} from '@adopt-dont-shop/proto';

import type { ApplicationsClient } from '../grpc-clients/applications-client.js';
import type { AuthClient } from '../grpc-clients/auth-client.js';
import type { PetsClient } from '../grpc-clients/pets-client.js';
import type { RescueClient } from '../grpc-clients/rescue-client.js';

import {
  applicationToView,
  buildTimeline,
  buildTimelineStats,
  homeVisitToView,
  myHomeVisitToView,
  landlordConsentToView,
  referenceCheckSummaryToView,
  referenceCheckToView,
  statsToView,
  timelineEntryToView,
  timelineNoteToView,
  type ApplicationView,
} from './applications-view.js';
import {
  buildProfileCompletionResponse,
  buildQuickApplicationCapability,
  withPreferenceDefaults,
  type ApplicationDefaults,
} from './profile-view.js';
import { buildMetadata } from '../middleware/metadata.js';
import { GRPC_TO_HTTP, handleGrpcError } from '../middleware/grpc-error.js';
import { buildPaginationEnvelope, parsePagination } from '../middleware/pagination.js';

import { lookupById } from '../utils/entity-names.js';

import { BODY_BOUNDS } from './body-bounds.js';
import { mapWithConcurrency } from './reports.js';
import { petToView } from './pets-view.js';

// ADS-1323: applicationIds fanned out one gRPC call per id with no cap — an
// unbounded array is a fan-out DoS vector, the same class of bug commit
// 08dc01a fixed for reports/execute.
const MAX_BULK_APPLICATION_IDS = 100;
const BULK_APPLICATION_CONCURRENCY_LIMIT = 5;

export type ApplicationsRoutesOptions = {
  client: ApplicationsClient;
  // ADS-1192: optional enrichment clients. The list route attaches
  // human-readable pet / applicant / rescue names when these are wired;
  // when absent (e.g. a partial boot / test harness) it degrades to
  // empty names rather than failing.
  petsClient?: PetsClient;
  rescueClient?: RescueClient;
  authClient?: AuthClient;
};

// Shared application view schema — the shape applicationToView() returns.
const APPLICATION_VIEW_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    petId: { type: 'string' },
    userId: { type: 'string' },
    rescueId: { type: 'string' },
    status: { type: 'string', enum: ['submitted', 'approved', 'rejected', 'withdrawn'] },
    stage: {
      type: 'string',
      enum: ['pending', 'reviewing', 'visiting', 'deciding', 'resolved', 'withdrawn'],
    },
    submittedAt: { type: 'string', nullable: true },
    reviewedAt: { type: 'string', nullable: true },
    reviewedBy: { type: 'string', nullable: true },
    reviewNotes: { type: 'string', nullable: true },
    data: { type: 'object', additionalProperties: true },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
} as const;

// The list route serves the base view PLUS the enriched names (ADS-1192).
// A response schema drops any property it doesn't declare (ADS-1184), so
// the enrichment fields must be declared here to reach the client.
// A status change or a visit on the application's timeline (TimelineItemView).
const TIMELINE_ITEM_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    application_id: { type: 'string' },
    event_type: { type: 'string' },
    title: { type: 'string' },
    description: { type: 'string' },
    created_at: { type: 'string' },
    created_by: { type: 'string' },
    previous_status: { type: 'string' },
    new_status: { type: 'string' },
    visit_id: { type: 'string' },
    visit_type: { type: 'string' },
    visit_scheduled_at: { type: 'string' },
    visit_outcome: { type: 'string' },
  },
} as const;

const APPLICATION_LIST_ITEM_SCHEMA = {
  type: 'object',
  properties: {
    ...APPLICATION_VIEW_SCHEMA.properties,
    userName: { type: 'string' },
    userEmail: { type: 'string' },
    petName: { type: 'string' },
    petType: { type: 'string' },
    petBreed: { type: 'string' },
    rescueName: { type: 'string' },
  },
} as const;

// Writes 30/min, reads 120/min — adopter + rescue-staff human use.
const RL_WRITE = { max: 30, timeWindow: '1 minute' } as const;
const RL_READ = { max: 120, timeWindow: '1 minute' } as const;

const num = (raw: unknown): number =>
  typeof raw === 'number' ? raw : typeof raw === 'string' ? Number.parseInt(raw, 10) || 0 : 0;

export const registerApplicationsRoutes = async (
  app: FastifyInstance,
  opts: ApplicationsRoutesOptions
): Promise<void> => {
  const { client, petsClient, rescueClient, authClient } = opts;

  await app.register(rateLimit, { global: false });

  // ---------- Frontend write contract (lib.applications) ----------
  //
  // The SPA's create is a single POST carrying the whole ApplicationData
  // object; the service models it as draft → submitted. So the gateway
  // ORCHESTRATES StartDraft → SaveDraftAnswers → SubmitDraft, threading
  // the optimistic-concurrency version from each response into the next,
  // and stores the frontend's data blob verbatim as answers so it
  // round-trips on read (applications-view.ts parses it back into `data`).

  app.post(
    '/api/v1/applications',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Create and submit an adoption application',
        body: {
          type: 'object',
          properties: {
            petId: BODY_BOUNDS.token,
          },
          required: ['petId'],
        },
        response: {
          201: {
            type: 'object',
            properties: {
              data: APPLICATION_VIEW_SCHEMA,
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
      const b = (req.body ?? {}) as Record<string, unknown>;
      // ADS-879: identity is never trusted from the body — always the
      // authenticated principal, so a stale/forged userId can't impersonate
      // another adopter even if a downstream permission check regresses.
      const adopterId = headerUserId(req) ?? '';
      const petId = (b.petId as string) ?? '';
      const meta = buildMetadata(req);
      try {
        const started = await client.startDraft({ adopterId, petId }, meta);
        const draft = requireApplication(started.application);

        const saved = await client.saveDraftAnswers(
          {
            applicationId: draft.applicationId,
            expectedVersion: draft.version,
            answersPatchJson: JSON.stringify(b),
          },
          meta
        );
        const withAnswers = requireApplication(saved.application);

        const submitted = await client.submitDraft(
          { applicationId: withAnswers.applicationId, expectedVersion: withAnswers.version },
          meta
        );
        return sendView(reply, submitted.application, 201);
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // PATCH /:id/status — the SPA's updateApplicationStatus. The frontend's
  // 4-value status maps onto the service's decision commands.
  app.patch<{ Params: { id: string } }>(
    '/api/v1/applications/:id/status',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Update application status',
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
            status: { type: 'string', enum: ['approved', 'rejected', 'withdrawn'] },
            notes: BODY_BOUNDS.longText,
          },
          required: ['status'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              data: APPLICATION_VIEW_SCHEMA,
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
      const b = (req.body ?? {}) as Record<string, unknown>;
      const target = b.status as string | undefined;
      const notes = b.notes as string | undefined;
      const id = req.params.id;
      const meta = buildMetadata(req);
      try {
        if (target === 'approved') {
          const res = await client.approve({ applicationId: id, notes }, meta);
          return sendView(reply, res.application);
        }
        if (target === 'rejected') {
          const res = await client.reject({ applicationId: id, reason: notes ?? '' }, meta);
          return sendView(reply, res.application);
        }
        if (target === 'withdrawn') {
          const res = await client.withdraw({ applicationId: id, reason: notes }, meta);
          return sendView(reply, res.application);
        }
        return reply.code(400).send({ error: `unsupported status transition: ${target ?? ''}` });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // PUT /:id/withdraw — the SPA's withdrawApplication.
  app.put<{ Params: { id: string } }>(
    '/api/v1/applications/:id/withdraw',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Withdraw an application',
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
            reason: BODY_BOUNDS.longText,
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              data: APPLICATION_VIEW_SCHEMA,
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
      const b = (req.body ?? {}) as Record<string, unknown>;
      try {
        const res = await client.withdraw(
          { applicationId: req.params.id, reason: b.reason as string | undefined },
          buildMetadata(req)
        );
        return sendView(reply, res.application);
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // PUT /:id — the SPA's updateApplication (edit answers). The frontend
  // sends the whole ApplicationData blob without a version, so we Get the
  // current version first, then SaveDraftAnswers with the blob. NOTE the
  // behaviour change vs the monolith: the service only allows answer edits
  // while the application is in `draft` / `under_review`; editing a
  // decided application surfaces the service's INVALID_ARGUMENT as 400.
  app.put<{ Params: { id: string } }>(
    '/api/v1/applications/:id',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Update application answers',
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
              data: APPLICATION_VIEW_SCHEMA,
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
      const b = (req.body ?? {}) as Record<string, unknown>;
      const id = req.params.id;
      const meta = buildMetadata(req);
      try {
        const current = await client.get({ applicationId: id, includeTimeline: false }, meta);
        const version = current.application?.version ?? 0;
        const res = await client.saveDraftAnswers(
          { applicationId: id, expectedVersion: version, answersPatchJson: JSON.stringify(b) },
          meta
        );
        return sendView(reply, res.application);
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // ---------- Service-shaped routes (draft + staff lifecycle) ----------
  // Lower-level RPC routes retained for rescue-staff / internal callers
  // that drive the granular lifecycle (the SPA's lib.applications uses the
  // frontend contract above). Responses are proto-JSON.

  app.patch<{ Params: { id: string } }>(
    '/api/v1/applications/:id/answers',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Save draft answers for an application',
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
            expectedVersion: { type: 'number' },
            answersPatchJson: BODY_BOUNDS.jsonBlob,
            referencesJson: BODY_BOUNDS.jsonBlob,
          },
          required: ['expectedVersion', 'answersPatchJson'],
        },
        response: {
          200: {
            type: 'object',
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
      const b = (req.body ?? {}) as Record<string, unknown>;
      const grpcReq: SaveDraftAnswersRequest = {
        applicationId: req.params.id,
        expectedVersion: num(b.expectedVersion),
        answersPatchJson: (b.answersPatchJson as string) ?? '',
        referencesJson: b.referencesJson as string | undefined,
      };
      try {
        const res = await client.saveDraftAnswers(grpcReq, buildMetadata(req));
        return reply.send(ApplicationsV1.SaveDraftAnswersResponse.toJSON(res));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/applications/:id/submit',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Submit a draft application',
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
            expectedVersion: { type: 'number' },
          },
          required: ['expectedVersion'],
        },
        response: {
          200: {
            type: 'object',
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
      const b = (req.body ?? {}) as Record<string, unknown>;
      const grpcReq: SubmitDraftRequest = {
        applicationId: req.params.id,
        expectedVersion: num(b.expectedVersion),
      };
      try {
        const res = await client.submitDraft(grpcReq, buildMetadata(req));
        return reply.send(ApplicationsV1.SubmitDraftResponse.toJSON(res));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // ---------- Bulk update (ADS-874) ----------
  //
  // ADS-642 (frontend): single-row stage transitions AND the multi-select
  // BulkActionBar both dispatch through this one endpoint — there is no
  // dedicated stage-transition route. `updates` is a free-form patch; we
  // translate the fields the SPA actually sends (status / stage / notes /
  // rejectionReason / withdrawalReason / scheduledAt / outcome) onto the
  // matching service command per application. A batch can mix valid and
  // invalid rows, so a single item's failure doesn't abort the others.
  app.patch(
    '/api/v1/applications/bulk-update',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Apply the same status/stage transition to a batch of applications',
        body: {
          type: 'object',
          properties: {
            applicationIds: {
              type: 'array',
              items: BODY_BOUNDS.token,
              maxItems: MAX_BULK_APPLICATION_IDS,
            },
            updates: {
              type: 'object',
              properties: {
                status: BODY_BOUNDS.token,
                stage: BODY_BOUNDS.token,
                notes: BODY_BOUNDS.longText,
                rejectionReason: BODY_BOUNDS.longText,
                withdrawalReason: BODY_BOUNDS.longText,
                scheduledAt: BODY_BOUNDS.token,
                scheduledDate: BODY_BOUNDS.token,
                outcome: BODY_BOUNDS.token,
              },
            },
          },
          required: ['applicationIds', 'updates'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              data: {
                type: 'object',
                properties: {
                  successCount: { type: 'number' },
                  failureCount: { type: 'number' },
                  failures: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        applicationId: { type: 'string' },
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
      const b = (req.body ?? {}) as Record<string, unknown>;
      const applicationIds = Array.isArray(b.applicationIds)
        ? b.applicationIds.filter((id): id is string => typeof id === 'string')
        : [];
      const updates = (b.updates ?? {}) as Record<string, unknown>;

      if (applicationIds.length === 0) {
        return reply.code(400).send({ error: 'applicationIds must be a non-empty array' });
      }
      // Defence-in-depth backstop to the schema's maxItems: reject an
      // over-cap list before any gRPC fan-out fires.
      if (applicationIds.length > MAX_BULK_APPLICATION_IDS) {
        return reply
          .code(400)
          .send({ error: `applicationIds exceeds the maximum of ${MAX_BULK_APPLICATION_IDS}` });
      }

      const meta = buildMetadata(req);
      // Bounded concurrency (ADS-1323) — mirrors reports.ts's mapWithConcurrency
      // fix for POST /reports/execute (commit 08dc01a): fan out at most
      // BULK_APPLICATION_CONCURRENCY_LIMIT gRPC calls at once instead of a
      // fully sequential loop over an unbounded id list.
      const settled = await mapWithConcurrency(
        applicationIds,
        BULK_APPLICATION_CONCURRENCY_LIMIT,
        applicationId => applyBulkUpdate(client, applicationId, updates, meta)
      );
      const failures = applicationIds
        .map((applicationId, i) => ({ applicationId, result: settled[i] }))
        .filter(
          (r): r is { applicationId: string; result: PromiseRejectedResult } =>
            r.result.status === 'rejected'
        )
        .map(r => ({ applicationId: r.applicationId, error: describeGrpcError(r.result.reason) }));

      return reply.send({
        data: {
          successCount: applicationIds.length - failures.length,
          failureCount: failures.length,
          failures,
        },
      });
    }
  );

  // ---------- Review / home visit / decision ----------

  app.post<{ Params: { id: string } }>(
    '/api/v1/applications/:id/review',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Start review of an application',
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
            note: BODY_BOUNDS.longText,
          },
        },
        response: {
          200: {
            type: 'object',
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
      const b = (req.body ?? {}) as Record<string, unknown>;
      const grpcReq: StartReviewRequest = {
        applicationId: req.params.id,
        note: b.note as string | undefined,
      };
      try {
        const res = await client.startReview(grpcReq, buildMetadata(req));
        return reply.send(ApplicationsV1.StartReviewResponse.toJSON(res));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/applications/:id/home-visit/schedule',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Schedule a home visit for an application',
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
            scheduledAt: BODY_BOUNDS.token,
            note: BODY_BOUNDS.longText,
            visitType: BODY_BOUNDS.token,
            mode: BODY_BOUNDS.token,
            videoLink: BODY_BOUNDS.url,
            assignedStaff: BODY_BOUNDS.token,
          },
          required: ['scheduledAt'],
        },
        response: {
          200: {
            type: 'object',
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
      const b = (req.body ?? {}) as Record<string, unknown>;
      const grpcReq: ScheduleHomeVisitRequest = {
        applicationId: req.params.id,
        scheduledAt: (b.scheduledAt as string) ?? '',
        note: b.note as string | undefined,
        visitType: b.visitType as string | undefined,
        mode: b.mode as string | undefined,
        videoLink: b.videoLink as string | undefined,
        assignedStaff: b.assignedStaff as string | undefined,
      };
      try {
        const res = await client.scheduleHomeVisit(grpcReq, buildMetadata(req));
        return reply.send(ApplicationsV1.ScheduleHomeVisitResponse.toJSON(res));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/applications/:id/home-visit/complete',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Complete a home visit for an application',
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
            outcome: BODY_BOUNDS.token,
            notes: BODY_BOUNDS.longText,
          },
          required: ['outcome'],
        },
        response: {
          200: {
            type: 'object',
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
      const b = (req.body ?? {}) as Record<string, unknown>;
      const grpcReq: CompleteHomeVisitRequest = {
        applicationId: req.params.id,
        outcome: parseHomeVisitOutcome(b.outcome as string | undefined),
        notes: b.notes as string | undefined,
      };
      try {
        const res = await client.completeHomeVisit(grpcReq, buildMetadata(req));
        return reply.send(ApplicationsV1.CompleteHomeVisitResponse.toJSON(res));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/applications/:id/approve',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Approve an application',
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
            notes: BODY_BOUNDS.longText,
          },
        },
        response: {
          200: {
            type: 'object',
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
      const b = (req.body ?? {}) as Record<string, unknown>;
      const grpcReq: ApproveRequest = {
        applicationId: req.params.id,
        notes: b.notes as string | undefined,
      };
      try {
        const res = await client.approve(grpcReq, buildMetadata(req));
        return reply.send(ApplicationsV1.ApproveResponse.toJSON(res));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/applications/:id/reject',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Reject an application',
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
            reason: BODY_BOUNDS.longText,
          },
          required: ['reason'],
        },
        response: {
          200: {
            type: 'object',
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
      const b = (req.body ?? {}) as Record<string, unknown>;
      const grpcReq: RejectRequest = {
        applicationId: req.params.id,
        reason: (b.reason as string) ?? '',
      };
      try {
        const res = await client.reject(grpcReq, buildMetadata(req));
        return reply.send(ApplicationsV1.RejectResponse.toJSON(res));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/applications/:id/withdraw',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Withdraw an application (service-shaped)',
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
            reason: BODY_BOUNDS.longText,
          },
        },
        response: {
          200: {
            type: 'object',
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
      const b = (req.body ?? {}) as Record<string, unknown>;
      const grpcReq: WithdrawRequest = {
        applicationId: req.params.id,
        reason: b.reason as string | undefined,
      };
      try {
        const res = await client.withdraw(grpcReq, buildMetadata(req));
        return reply.send(ApplicationsV1.WithdrawResponse.toJSON(res));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/applications/:id/adopt',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Mark an application as adopted',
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
        const res = await client.markAdopted({ applicationId: req.params.id }, buildMetadata(req));
        return reply.send(ApplicationsV1.MarkAdoptedResponse.toJSON(res));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // ---------- Reads ----------

  // Registered before /:id so the static `stats` segment wins over the
  // param route. Collapses the service's raw per-status counts to the
  // SPA's ApplicationStatsSchema, wrapped in `{ data }`.
  app.get(
    '/api/v1/applications/stats',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['applications'],
        summary: 'Get application statistics',
        querystring: {
          type: 'object',
          properties: {
            rescue: { type: 'string' },
            adopter: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              data: {
                type: 'object',
                properties: {
                  total: { type: 'number' },
                  submitted: { type: 'number' },
                  underReview: { type: 'number' },
                  approved: { type: 'number' },
                  rejected: { type: 'number' },
                  pendingReferences: { type: 'number' },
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
      const q = req.query as Record<string, string | undefined>;
      try {
        const res = await client.getStats(
          { rescueIdFilter: q.rescue, adopterIdFilter: q.adopter },
          buildMetadata(req)
        );
        return reply.send({ data: statsToView(res) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get(
    '/api/v1/applications',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['applications'],
        summary: 'List applications',
        querystring: {
          type: 'object',
          properties: {
            page: { type: 'string' },
            limit: { type: 'string' },
            status: { type: 'string' },
            rescue: { type: 'string' },
            adopter: { type: 'string' },
            petId: { type: 'string' },
            search: { type: 'string' },
            petType: { type: 'string' },
            petBreed: { type: 'string' },
            priority: { type: 'string' },
            submittedFrom: { type: 'string' },
            submittedTo: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: {
                type: 'array',
                items: APPLICATION_LIST_ITEM_SCHEMA,
              },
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
      const q = req.query as Record<string, string | undefined>;
      const pagination = parsePagination(q, { page: 1, limit: 20 });
      if (!pagination.ok) {
        return reply.code(400).send({ error: pagination.error });
      }
      const grpcReq: ListApplicationsRequest = {
        page: pagination.page,
        limit: pagination.limit,
        statusFilter: parseStatus(q.status),
        rescueIdFilter: q.rescue,
        adopterIdFilter: q.adopter,
        petIdFilter: q.petId,
        search: q.search,
        petTypeFilter: q.petType,
        petBreedFilter: q.petBreed,
        priorityFilter: q.priority,
        submittedFrom: q.submittedFrom,
        submittedTo: q.submittedTo,
      };
      const meta = buildMetadata(req);
      try {
        const res = await client.list(grpcReq, meta);
        // Stage B: map to the frontend view + drop draft/unspecified rows,
        // then wrap in the canonical { success, data, pagination } envelope
        // so the shared DataTable can render "Page X of Y" and gate Next.
        const views = res.applications
          .map(applicationToView)
          .filter((v): v is ApplicationView => v !== null);
        // ADS-1192: attach human-readable pet / applicant / rescue names.
        const data = await enrichApplicationViews(
          views,
          { petsClient, rescueClient, authClient },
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

  app.get<{ Params: { id: string } }>(
    '/api/v1/applications/:id',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['applications'],
        summary: 'Get an application by ID',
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
            timeline: { type: 'string', enum: ['true', 'false'] },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              data: APPLICATION_LIST_ITEM_SCHEMA,
              timeline: { type: 'array', items: TIMELINE_ITEM_SCHEMA },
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
      const q = req.query as Record<string, string | undefined>;
      try {
        const meta = buildMetadata(req);
        const res = await client.get(
          { applicationId: req.params.id, includeTimeline: q.timeline === 'true' },
          meta
        );
        // Stage B: a draft / unspecified application has no frontend
        // representation — treat it as not found rather than emitting a
        // shape the SPA can't parse.
        const view = res.application ? applicationToView(res.application) : null;
        if (view === null) {
          return reply.code(404).send({ error: 'application not found' });
        }
        // Same pet / applicant / rescue names as the list, so the detail
        // pages render names instead of raw ids.
        const [data] = await enrichApplicationViews(
          [view],
          { petsClient, rescueClient, authClient },
          meta
        );
        // Status changes and visits only. Staff notes come from /timeline.
        return reply.send(
          q.timeline === 'true'
            ? { data, timeline: res.timeline.map(timelineEntryToView) }
            : { data }
        );
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // ---------- Application drafts (autosave scratchpad) ----------
  //
  // Backend-synced draft for a (caller, pet) pair — the autosave the SPA
  // writes while the adopter fills out the form (useApplicationDraft.ts).
  // Scoped to the caller via x-user-id metadata; distinct from the
  // event-sourced draft Application above. `drafts/:petId` is two static-
  // then-param segments, so it never collides with the one-segment
  // `/api/v1/applications/:id` route.

  app.get<{ Params: { petId: string } }>(
    '/api/v1/applications/drafts/:petId',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['applications'],
        summary: "Get the caller's saved draft for a pet",
        params: {
          type: 'object',
          properties: {
            petId: { type: 'string' },
          },
          required: ['petId'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              data: {
                type: 'object',
                properties: {
                  petId: { type: 'string' },
                  answers: { type: 'object', additionalProperties: true },
                  updatedAt: { type: 'string' },
                  expiresAt: { type: 'string', nullable: true },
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
        const res = await client.getApplicationDraft(
          { petId: req.params.petId },
          buildMetadata(req)
        );
        // No draft yet is the common case — 404 is the SPA's "start fresh"
        // signal (useApplicationDraft treats it as non-error).
        if (!res.found) {
          return reply.code(404).send({ error: 'draft not found' });
        }
        return reply.send({ data: draftToView(req.params.petId, res) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.put<{ Params: { petId: string } }>(
    '/api/v1/applications/drafts/:petId',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: "Upsert the caller's draft for a pet (last-write-wins)",
        params: {
          type: 'object',
          properties: {
            petId: { type: 'string' },
          },
          required: ['petId'],
        },
        body: {
          type: 'object',
          properties: {
            answers: { type: 'object' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              data: {
                type: 'object',
                properties: {
                  petId: { type: 'string' },
                  answers: { type: 'object', additionalProperties: true },
                  updatedAt: { type: 'string' },
                  expiresAt: { type: 'string', nullable: true },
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
      const b = (req.body ?? {}) as Record<string, unknown>;
      const answers = b.answers ?? {};
      try {
        const res = await client.saveApplicationDraft(
          { petId: req.params.petId, answersJson: JSON.stringify(answers) },
          buildMetadata(req)
        );
        return reply.send({ data: draftToView(req.params.petId, res) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.delete<{ Params: { petId: string } }>(
    '/api/v1/applications/drafts/:petId',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: "Delete the caller's draft for a pet",
        params: {
          type: 'object',
          properties: {
            petId: { type: 'string' },
          },
          required: ['petId'],
        },
        response: {
          204: {
            type: 'null',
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
        await client.deleteApplicationDraft({ petId: req.params.petId }, buildMetadata(req));
        return reply.code(204).send();
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // ---------- Adopter application defaults ----------
  //
  // Reusable personal-info / living-situation / pet-experience / references
  // data the SPA uses to pre-populate new applications (applicationProfileService.ts).
  // Always scoped to the caller via x-user-id metadata — no id in the URL or body.

  app.get(
    '/api/v1/profile/application-defaults',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['applications'],
        summary: "Get the caller's saved application defaults",
        response: {
          200: {
            type: 'object',
            properties: {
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
      try {
        const res = await client.getApplicationDefaults({}, buildMetadata(req));
        return reply.send({ data: res.defaultsJson === '' ? {} : JSON.parse(res.defaultsJson) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.put(
    '/api/v1/profile/application-defaults',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: "Deep-merge a patch into the caller's saved application defaults",
        body: {
          type: 'object',
          properties: {
            applicationDefaults: { type: 'object' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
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
      const b = (req.body ?? {}) as Record<string, unknown>;
      const patch = b.applicationDefaults ?? {};
      try {
        const res = await client.updateApplicationDefaults(
          { defaultsPatchJson: JSON.stringify(patch) },
          buildMetadata(req)
        );
        return reply.send({ data: JSON.parse(res.defaultsJson) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // ---------- Home visits (ADS-1152) ----------
  //
  // Granular per-visit detail — apps/rescue's applicationService.ts
  // getHomeVisits() / updateHomeVisit(). Registered as two more segments
  // under /:id, so it never collides with the one-segment
  // /api/v1/applications/:id route.

  app.get<{ Params: { id: string } }>(
    '/api/v1/applications/:id/home-visits',
    { config: { rateLimit: RL_READ }, schema: { tags: ['applications'] } },
    async (req, reply) => {
      try {
        const res = await client.listHomeVisits(
          { applicationId: req.params.id },
          buildMetadata(req)
        );
        return reply.send({ success: true, visits: res.visits.map(homeVisitToView) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.put<{ Params: { id: string; visitId: string } }>(
    '/api/v1/applications/:id/home-visits/:visitId',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        body: {
          type: 'object',
          properties: {
            status: BODY_BOUNDS.token,
            scheduled_date: BODY_BOUNDS.token,
            scheduled_time: BODY_BOUNDS.token,
            assigned_staff: BODY_BOUNDS.name,
            notes: BODY_BOUNDS.longText,
            outcome: BODY_BOUNDS.token,
            conditions: BODY_BOUNDS.longText,
            outcome_notes: BODY_BOUNDS.longText,
            reschedule_reason: BODY_BOUNDS.longText,
            cancelled_reason: BODY_BOUNDS.longText,
            cancelled_at: BODY_BOUNDS.token,
            completed_at: BODY_BOUNDS.token,
            mode: BODY_BOUNDS.token,
            video_link: BODY_BOUNDS.url,
          },
        },
      },
    },
    async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const grpcReq: UpdateHomeVisitRequest = {
        applicationId: req.params.id,
        visitId: req.params.visitId,
        status: b.status as string | undefined,
        scheduledDate: b.scheduled_date as string | undefined,
        scheduledTime: b.scheduled_time as string | undefined,
        assignedStaff: b.assigned_staff as string | undefined,
        notes: b.notes as string | undefined,
        outcome: b.outcome as string | undefined,
        // conditions has no dedicated home_visits column; it's a
        // rescue-supplied elaboration of a 'conditional' outcome, so it
        // folds into outcome_notes. A checker's plain outcome notes arrive as
        // outcome_notes (#1929); `conditions` wins when both are sent.
        outcomeNotes: (b.conditions ?? b.outcome_notes) as string | undefined,
        rescheduleReason: b.reschedule_reason as string | undefined,
        cancelledReason: b.cancelled_reason as string | undefined,
        completedAt: b.completed_at as string | undefined,
        mode: b.mode as string | undefined,
        videoLink: b.video_link as string | undefined,
      };
      try {
        const res = await client.updateHomeVisit(grpcReq, buildMetadata(req));
        if (res.visit === undefined) {
          return reply.code(500).send({ error: 'unexpected home visit state' });
        }
        return reply.send({
          success: true,
          message: 'Home visit updated',
          visit: homeVisitToView(res.visit),
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // ---------- Visit slots and adopter booking (#1930) ----------
  //
  // Rescue staff publish slots under /rescues/:rescueId/visit-slots. The adopter who owns the
  // application lists the free slots, books one, and reschedules or cancels it until 24 hours
  // before the visit. All the rules (ownership, the 24-hour and two-reschedule limits, one booking
  // per slot) live in the service. Reasons are personal data: forwarded, never logged.

  const visitSlotView = (s: VisitSlot) => ({
    slotId: s.slotId,
    rescueId: s.rescueId,
    startsAt: s.startsAt,
    durationMinutes: s.durationMinutes,
    visitType: s.visitType,
    mode: s.mode,
    booked: s.booked,
    ...(s.videoLink !== undefined ? { videoLink: s.videoLink } : {}),
    ...(s.checkerUserId !== undefined ? { checkerUserId: s.checkerUserId } : {}),
  });

  app.post<{
    Params: { rescueId: string };
    Body: {
      startsAt: string;
      durationMinutes: number;
      visitType: 'home_check' | 'meet_and_greet';
      mode: 'in_person' | 'video';
      videoLink?: string;
      checkerUserId?: string;
    };
  }>(
    '/api/v1/rescues/:rescueId/visit-slots',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Publish a visit slot',
        body: {
          type: 'object',
          required: ['startsAt', 'durationMinutes', 'visitType', 'mode'],
          properties: {
            startsAt: { type: 'string', maxLength: 40 },
            durationMinutes: { type: 'integer', minimum: 15, maximum: 240 },
            visitType: { type: 'string', enum: ['home_check', 'meet_and_greet'] },
            mode: { type: 'string', enum: ['in_person', 'video'] },
            videoLink: BODY_BOUNDS.url,
            checkerUserId: BODY_BOUNDS.token,
          },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.createVisitSlot(
          {
            rescueId: req.params.rescueId,
            startsAt: req.body.startsAt,
            durationMinutes: req.body.durationMinutes,
            visitType: req.body.visitType,
            mode: req.body.mode,
            ...(req.body.videoLink !== undefined ? { videoLink: req.body.videoLink } : {}),
            ...(req.body.checkerUserId !== undefined
              ? { checkerUserId: req.body.checkerUserId }
              : {}),
          },
          buildMetadata(req)
        );
        return reply.code(201).send({ data: res.slot ? visitSlotView(res.slot) : null });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<{ Params: { rescueId: string }; Querystring: { from?: string } }>(
    '/api/v1/rescues/:rescueId/visit-slots',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['applications'],
        summary: "List a rescue's visit slots, booked or not",
        querystring: {
          type: 'object',
          properties: { from: { type: 'string', maxLength: 40 } },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.listVisitSlots(
          {
            rescueId: req.params.rescueId,
            ...(req.query.from !== undefined ? { from: req.query.from } : {}),
          },
          buildMetadata(req)
        );
        return reply.send({ data: res.slots.map(visitSlotView) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.delete<{ Params: { rescueId: string; slotId: string } }>(
    '/api/v1/rescues/:rescueId/visit-slots/:slotId',
    {
      config: { rateLimit: RL_WRITE },
      schema: { tags: ['applications'], summary: 'Withdraw an unbooked visit slot' },
    },
    async (req, reply) => {
      try {
        await client.deleteVisitSlot(
          { rescueId: req.params.rescueId, slotId: req.params.slotId },
          buildMetadata(req)
        );
        return reply.code(204).send();
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<{ Params: { id: string }; Querystring: { visitType?: string } }>(
    '/api/v1/applications/:id/visit-slots',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['applications'],
        summary: 'List the free visit slots for an application',
        querystring: {
          type: 'object',
          properties: { visitType: { type: 'string', enum: ['home_check', 'meet_and_greet'] } },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.listAvailableVisitSlots(
          {
            applicationId: req.params.id,
            ...(req.query.visitType !== undefined ? { visitType: req.query.visitType } : {}),
          },
          buildMetadata(req)
        );
        return reply.send({ data: res.slots.map(visitSlotView) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { id: string }; Body: { slotId: string } }>(
    '/api/v1/applications/:id/visit-booking',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Book a visit slot',
        body: {
          type: 'object',
          required: ['slotId'],
          properties: { slotId: BODY_BOUNDS.token },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.bookVisitSlot(
          { applicationId: req.params.id, slotId: req.body.slotId },
          buildMetadata(req)
        );
        return reply.code(201).send({ data: res.visit ? homeVisitToView(res.visit) : null });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.put<{ Params: { id: string; visitId: string }; Body: { slotId: string; reason: string } }>(
    '/api/v1/applications/:id/visit-booking/:visitId',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Reschedule a booked visit to another slot',
        body: {
          type: 'object',
          required: ['slotId', 'reason'],
          properties: {
            slotId: BODY_BOUNDS.token,
            reason: { type: 'string', minLength: 1, maxLength: 1000 },
          },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.rescheduleVisitBooking(
          {
            applicationId: req.params.id,
            visitId: req.params.visitId,
            slotId: req.body.slotId,
            reason: req.body.reason,
          },
          buildMetadata(req)
        );
        return reply.send({ data: res.visit ? homeVisitToView(res.visit) : null });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Params: { id: string; visitId: string }; Body: { reason: string } }>(
    '/api/v1/applications/:id/visit-booking/:visitId/cancel',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Cancel a booked visit',
        body: {
          type: 'object',
          required: ['reason'],
          properties: { reason: { type: 'string', minLength: 1, maxLength: 1000 } },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.cancelVisitBooking(
          {
            applicationId: req.params.id,
            visitId: req.params.visitId,
            reason: req.body.reason,
          },
          buildMetadata(req)
        );
        return reply.send({ data: res.visit ? homeVisitToView(res.visit) : null });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // The visits assigned to the caller, for volunteer checkers (#1929). Registered outside the
  // /applications/:id tree: it is the checker's own list, not part of any one application.
  app.get(
    '/api/v1/home-visits/mine',
    { config: { rateLimit: RL_READ }, schema: { tags: ['applications'] } },
    async (req, reply) => {
      try {
        const res = await client.listMyHomeVisits({}, buildMetadata(req));
        return reply.send({ success: true, visits: res.visits.map(myHomeVisitToView) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // ---------- Reference checks (ADS-1140) ----------

  // Each reference on the application with its status and request emails sent (#1937). For the
  // rescue's reviewing staff only; the service handler enforces that. The ids are the ones the two
  // routes below take.
  app.get<{ Params: { id: string } }>(
    '/api/v1/applications/:id/references',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['applications'],
        summary: 'List the references on an application with their check status',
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
                    id: { type: 'string' },
                    name: { type: 'string' },
                    relationship: { type: 'string' },
                    status: { type: 'string' },
                    sendCount: { type: 'number' },
                    canSendRequest: { type: 'boolean' },
                  },
                },
              },
              maxSends: { type: 'number' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.listReferenceChecks(
          { applicationId: req.params.id },
          buildMetadata(req)
        );
        return reply.send({
          success: true,
          data: res.references.map(referenceCheckSummaryToView),
          maxSends: res.maxSends,
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/applications/:id/references',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        body: {
          type: 'object',
          properties: {
            referenceId: BODY_BOUNDS.token,
            status: BODY_BOUNDS.token,
            notes: BODY_BOUNDS.longText,
            contacted_at: BODY_BOUNDS.token,
          },
          required: ['referenceId'],
        },
      },
    },
    async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const referenceId = b.referenceId as string | undefined;
      if (referenceId === undefined || referenceId === '') {
        return reply.code(400).send({ error: 'referenceId is required' });
      }
      const grpcReq: UpdateReferenceCheckRequest = {
        applicationId: req.params.id,
        referenceId,
        status: b.status as string | undefined,
        notes: b.notes as string | undefined,
        contactedAt: b.contacted_at as string | undefined,
      };
      try {
        const res = await client.updateReferenceCheck(grpcReq, buildMetadata(req));
        if (res.reference === undefined) {
          return reply.code(500).send({ error: 'unexpected reference check state' });
        }
        return reply.send({ success: true, data: referenceCheckToView(res.reference) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // Email the referee a one-time link to answer a reference request (#1937). No body: the
  // application and referee come from the path. The cap, the closed-application rules and the
  // permission check live in the service handler; the per-route limit only slows a click storm.
  app.post<{ Params: { id: string; referenceId: string } }>(
    '/api/v1/applications/:id/references/:referenceId/request',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { tags: ['applications'] },
    },
    async (req, reply) => {
      try {
        const res = await client.sendReferenceRequest(
          { applicationId: req.params.id, referenceId: req.params.referenceId },
          buildMetadata(req)
        );
        if (res.reference === undefined) {
          return reply.code(500).send({ error: 'unexpected reference check state' });
        }
        return reply.send({
          success: true,
          data: referenceCheckToView(res.reference),
          expiresAt: res.expiresAt,
          sendCount: res.sendCount,
          maxSends: res.maxSends,
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // ---------- Landlord consent (#1935) ----------
  //
  // Advisory record of an adopter's landlord pet consent: never blocks submission
  // or approval. The consent file itself goes through the AV-scanned
  // POST /:id/documents route (type=landlord_consent) and is then pointed at here.
  // Access (owning adopter / that rescue's staff) is enforced by the service handler.

  app.get<{ Params: { id: string } }>(
    '/api/v1/applications/:id/landlord-consent',
    { config: { rateLimit: RL_READ }, schema: { tags: ['applications'] } },
    async (req, reply) => {
      try {
        const res = await client.getLandlordConsent(
          { applicationId: req.params.id },
          buildMetadata(req)
        );
        if (res.consent === undefined) {
          return reply.code(500).send({ error: 'unexpected landlord consent state' });
        }
        return reply.send({ success: true, data: landlordConsentToView(res.consent) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.patch<{ Params: { id: string }; Body: { status: string; documentId?: string } }>(
    '/api/v1/applications/:id/landlord-consent',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        body: {
          type: 'object',
          properties: {
            status: {
              type: 'string',
              enum: ['letter_generated', 'consent_uploaded', 'verified'],
            },
            documentId: BODY_BOUNDS.token,
          },
          required: ['status'],
        },
      },
    },
    async (req, reply) => {
      const grpcReq: UpdateLandlordConsentRequest = {
        applicationId: req.params.id,
        status: req.body.status,
        documentId: req.body.documentId,
      };
      try {
        const res = await client.updateLandlordConsent(grpcReq, buildMetadata(req));
        if (res.consent === undefined) {
          return reply.code(500).send({ error: 'unexpected landlord consent state' });
        }
        return reply.send({ success: true, data: landlordConsentToView(res.consent) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // ---------- Timeline (ADS-1139) ----------
  //
  // Composes the event-sourced status-transition timeline
  // (GetApplication's include_timeline) with the plain-table timeline
  // notes into one chronological list — see applications-view.ts's
  // buildTimeline / buildTimelineStats.

  app.get<{ Params: { id: string } }>(
    '/api/v1/applications/:id/timeline',
    { config: { rateLimit: RL_READ }, schema: { tags: ['applications'] } },
    async (req, reply) => {
      try {
        const meta = buildMetadata(req);
        const [got, notes] = await Promise.all([
          client.get({ applicationId: req.params.id, includeTimeline: true }, meta),
          client.listTimelineNotes({ applicationId: req.params.id }, meta),
        ]);
        return reply.send({ data: buildTimeline(got.timeline, notes.notes) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/applications/:id/timeline/stats',
    { config: { rateLimit: RL_READ }, schema: { tags: ['applications'] } },
    async (req, reply) => {
      try {
        const meta = buildMetadata(req);
        const [got, notes] = await Promise.all([
          client.get({ applicationId: req.params.id, includeTimeline: true }, meta),
          client.listTimelineNotes({ applicationId: req.params.id }, meta),
        ]);
        return reply.send(buildTimelineStats(buildTimeline(got.timeline, notes.notes)));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // POST .../timeline/notes and .../timeline/events both write to the
  // same application_timeline_notes store (timeline-notes-handlers.ts) —
  // a manually-added timeline entry is a "note" either way; `events`
  // additionally carries an event_type the note store keeps as note_type.
  const addTimelineNoteHandler = async (
    req: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply
  ) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const noteType = (b.event_type ?? b.note_type) as string | undefined;
    try {
      const res = await client.addTimelineNote(
        {
          applicationId: req.params.id,
          title: (b.title as string) ?? '',
          description: (b.description as string) ?? '',
          noteType,
          metadataJson: b.metadata !== undefined ? JSON.stringify(b.metadata) : undefined,
        },
        buildMetadata(req)
      );
      if (res.note === undefined) {
        return reply.code(500).send({ error: 'unexpected timeline note state' });
      }
      return reply.code(201).send({ success: true, data: timelineNoteToView(res.note) });
    } catch (err) {
      return handleGrpcError(err, reply);
    }
  };

  const addTimelineNoteSchema = {
    tags: ['applications'],
    body: {
      type: 'object',
      properties: {
        title: BODY_BOUNDS.name,
        description: BODY_BOUNDS.longText,
        event_type: BODY_BOUNDS.token,
        note_type: BODY_BOUNDS.token,
      },
    },
  } as const;

  app.post<{ Params: { id: string } }>(
    '/api/v1/applications/:id/timeline/notes',
    { config: { rateLimit: RL_WRITE }, schema: addTimelineNoteSchema },
    addTimelineNoteHandler
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/applications/:id/timeline/events',
    { config: { rateLimit: RL_WRITE }, schema: addTimelineNoteSchema },
    addTimelineNoteHandler
  );

  // ---------- Post-adoption check-in settings (#1906) ----------
  //
  // Per-rescue schedule for post-adoption check-ins (off by default). The
  // service gates both calls on rescues.update scoped to :rescueId and owns
  // the offsets validation; the gateway only shapes the body.

  const checkInSettingsView = (rescueId: string, s: CheckInSettings | undefined) => ({
    rescueId,
    enabled: s?.enabled ?? false,
    offsetsDays: s?.offsetsDays ?? [],
  });

  app.get<{ Params: { rescueId: string } }>(
    '/api/v1/rescues/:rescueId/check-in-settings',
    { config: { rateLimit: RL_READ }, schema: { tags: ['applications'] } },
    async (req, reply) => {
      try {
        const res = await client.getCheckInSettings(
          { rescueId: req.params.rescueId },
          buildMetadata(req)
        );
        return reply.send({ data: checkInSettingsView(req.params.rescueId, res.settings) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.put<{
    Params: { rescueId: string };
    Body: { enabled: boolean; offsetsDays?: number[] };
  }>(
    '/api/v1/rescues/:rescueId/check-in-settings',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        body: {
          type: 'object',
          required: ['enabled'],
          properties: {
            enabled: { type: 'boolean' },
            offsetsDays: { type: 'array', maxItems: 20, items: { type: 'integer' } },
          },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.updateCheckInSettings(
          {
            rescueId: req.params.rescueId,
            enabled: req.body.enabled,
            offsetsDays: req.body.offsetsDays ?? [],
          },
          buildMetadata(req)
        );
        return reply.send({ data: checkInSettingsView(req.params.rescueId, res.settings) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // ---------- Adopter check-in answers (#1908) ----------
  //
  // Self-scoped: the service lists and answers only check-ins where the
  // caller is the adopter, refuses a second answer, and validates the id.
  // The note is personal data: it is forwarded, never logged, and never
  // returned to the adopter.

  const adopterCheckInView = (c: AdopterCheckIn) => ({
    checkInId: c.checkInId,
    applicationId: c.applicationId,
    rescueId: c.rescueId,
    petId: c.petId,
    offsetDays: c.offsetDays,
    dueAt: c.dueAt,
    sentAt: c.sentAt,
    respondedAt: c.respondedAt ?? null,
    mood: c.mood ?? null,
  });

  app.get(
    '/api/v1/check-ins',
    {
      config: { rateLimit: RL_READ },
      schema: { tags: ['applications'], summary: "List the caller's pending check-ins" },
    },
    async (req, reply) => {
      try {
        const res = await client.listMyPendingCheckIns({}, buildMetadata(req));
        return reply.send({ data: res.checkIns.map(adopterCheckInView) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{
    Params: { id: string };
    Body: { mood: 'going_well' | 'some_challenges' | 'struggling'; note?: string };
  }>(
    '/api/v1/check-ins/:id/response',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        summary: 'Answer one of your check-ins',
        body: {
          type: 'object',
          required: ['mood'],
          properties: {
            mood: { type: 'string', enum: ['going_well', 'some_challenges', 'struggling'] },
            note: { type: 'string', maxLength: 1000 },
          },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.respondToCheckIn(
          {
            checkInId: req.params.id,
            mood: req.body.mood,
            ...(req.body.note !== undefined ? { note: req.body.note } : {}),
          },
          buildMetadata(req)
        );
        return reply.send({ data: res.checkIn ? adopterCheckInView(res.checkIn) : null });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // ---------- Rescue view of check-ins (#1909) ----------
  //
  // The rescue's staff list the check-ins sent to their adopters, with the
  // answers and notes. The service gates on applications.read and membership
  // of :rescueId (only that rescue's staff). needsAttention=true narrows to
  // struggling answers. The note is personal data: returned, never logged.

  const rescueCheckInView = (c: RescueCheckIn) => ({
    checkInId: c.checkInId,
    applicationId: c.applicationId,
    adopterId: c.adopterId,
    petId: c.petId,
    offsetDays: c.offsetDays,
    dueAt: c.dueAt,
    sentAt: c.sentAt,
    respondedAt: c.respondedAt ?? null,
    mood: c.mood ?? null,
    note: c.note ?? null,
  });

  app.get<{
    Params: { rescueId: string };
    Querystring: { needsAttention?: boolean; page?: number; limit?: number };
  }>(
    '/api/v1/rescues/:rescueId/check-ins',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['applications'],
        summary: "List the rescue's post-adoption check-ins",
        querystring: {
          type: 'object',
          properties: {
            needsAttention: { type: 'boolean' },
            page: { type: 'integer', minimum: 1 },
            limit: { type: 'integer', minimum: 1, maximum: 100 },
          },
        },
      },
    },
    async (req, reply) => {
      const page = req.query.page ?? 1;
      const limit = req.query.limit ?? 20;
      try {
        const res = await client.listCheckIns(
          {
            rescueId: req.params.rescueId,
            needsAttentionOnly: req.query.needsAttention ?? false,
            page,
            limit,
          },
          buildMetadata(req)
        );
        return reply.send({
          data: res.checkIns.map(rescueCheckInView),
          pagination: {
            page,
            limit,
            total: res.total,
            totalPages: Math.ceil(res.total / limit),
          },
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // ---------- Applicant profile (ADS-1140) ----------
  //
  // apps/client's applicationProfileService.ts. application-preferences
  // is a separate feature-toggle store from application-defaults above;
  // completion / pre-population / quick-application are all composed
  // from the stored ApplicationDefaults (no dedicated proto surface) —
  // see profile-view.ts.

  app.get(
    '/api/v1/profile/application-preferences',
    { config: { rateLimit: RL_READ }, schema: { tags: ['applications'] } },
    async (req, reply) => {
      try {
        const res = await client.getApplicationPreferences({}, buildMetadata(req));
        const stored = res.preferencesJson === '' ? {} : JSON.parse(res.preferencesJson);
        return reply.send(withPreferenceDefaults(stored));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.put(
    '/api/v1/profile/application-preferences',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        body: {
          type: 'object',
          properties: { applicationPreferences: { type: 'object' } },
        },
      },
    },
    async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const patch = b.applicationPreferences ?? {};
      try {
        const res = await client.updateApplicationPreferences(
          { preferencesPatchJson: JSON.stringify(patch) },
          buildMetadata(req)
        );
        return reply.send(withPreferenceDefaults(JSON.parse(res.preferencesJson)));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get(
    '/api/v1/profile/completion',
    { config: { rateLimit: RL_READ }, schema: { tags: ['applications'] } },
    async (req, reply) => {
      try {
        const res = await client.getApplicationDefaults({}, buildMetadata(req));
        const defaults: ApplicationDefaults =
          res.defaultsJson === '' ? {} : JSON.parse(res.defaultsJson);
        return reply.send(buildProfileCompletionResponse(defaults, null));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get(
    '/api/v1/profile/pre-population',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['applications'],
        querystring: { type: 'object', properties: { petId: { type: 'string' } } },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.getApplicationDefaults({}, buildMetadata(req));
        return reply.send(res.defaultsJson === '' ? {} : JSON.parse(res.defaultsJson));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // POST /quick-application — pre-fills + submits a new application from
  // the adopter's saved defaults (the event-sourced create path: the same
  // StartDraft → SaveDraftAnswers → SubmitDraft orchestration POST
  // /api/v1/applications uses). Rejects with 400 + the missing sections
  // when the saved profile isn't complete enough to quick-apply with.
  app.post(
    '/api/v1/profile/quick-application',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['applications'],
        body: {
          type: 'object',
          properties: { petId: BODY_BOUNDS.token },
          required: ['petId'],
        },
      },
    },
    async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const petId = (b.petId as string) ?? '';
      if (petId === '') {
        return reply.code(400).send({ error: 'petId is required' });
      }
      const meta = buildMetadata(req);
      try {
        const defaultsRes = await client.getApplicationDefaults({}, meta);
        const defaults: ApplicationDefaults =
          defaultsRes.defaultsJson === '' ? {} : JSON.parse(defaultsRes.defaultsJson);

        const capability = buildQuickApplicationCapability(defaults);
        if (!capability.canProceed) {
          return reply.code(400).send({
            error: 'profile is not complete enough for a quick application',
            data: { missingFields: capability.missingFields },
          });
        }

        const adopterId = headerUserId(req) ?? '';
        const started = await client.startDraft({ adopterId, petId }, meta);
        const draft = requireApplication(started.application);
        const saved = await client.saveDraftAnswers(
          {
            applicationId: draft.applicationId,
            expectedVersion: draft.version,
            answersPatchJson: JSON.stringify(defaults),
          },
          meta
        );
        const withAnswers = requireApplication(saved.application);
        const submitted = await client.submitDraft(
          { applicationId: withAnswers.applicationId, expectedVersion: withAnswers.version },
          meta
        );
        const application = requireApplication(submitted.application);

        return reply.code(201).send({
          applicationId: application.applicationId,
          prePopulationData: { defaults },
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );
};

// --- List enrichment (ADS-1192) --------------------------------------
//
// The applications list carries only ids; the admin Applications table
// needs human-readable names. Enrich each row AT THE GATEWAY from the
// page's UNIQUE pet / applicant / rescue ids — a deduped fan-out to the
// pets, auth and rescue clients (page sizes are ~20-25, so ≤~75 lookups
// per page and there is no batch RPC). A per-lookup failure is tolerated
// (that name is left empty), and a missing client (partial boot / test
// harness) simply skips that dimension — the list never fails because a
// name couldn't resolve.

type ApplicationEnrichment = {
  userName: string;
  userEmail: string;
  petName: string;
  petType: string;
  petBreed: string;
  rescueName: string;
};

type EnrichmentClients = {
  petsClient?: PetsClient;
  rescueClient?: RescueClient;
  authClient?: AuthClient;
};

function fullName(user: GetApplicantProfileResponse): string {
  return [user.firstName, user.lastName]
    .filter((part): part is string => part !== undefined && part !== '')
    .join(' ');
}

// The breed name the pets API shows (kept in the pet's extra_json; the proto has only ids).
function petBreedName(pet: Pet): string {
  const breed = petToView(pet).breed;
  return typeof breed === 'string' ? breed : '';
}

function petTypeToken(type: PetsV1.PetType): string {
  return type > 0 ? PetsV1.petTypeToJSON(type).slice('PET_TYPE_'.length).toLowerCase() : '';
}

async function enrichApplicationViews(
  views: ReadonlyArray<ApplicationView>,
  clients: EnrichmentClients,
  meta: Metadata
): Promise<Array<ApplicationView & ApplicationEnrichment>> {
  const userIdByApplication = new Map(views.map(v => [v.id, v.userId]));
  const [pets, applicants, rescues] = await Promise.all([
    lookupById<Pet>(
      views.map(v => v.petId),
      id => clients.petsClient?.get({ petId: id }, meta).then(r => r.pet)
    ),
    // Keyed by application, not user: auth only reveals an applicant to a
    // caller who may read that particular application (rescue staff of its
    // rescue, or an admin).
    lookupById<GetApplicantProfileResponse>(
      views.map(v => v.id),
      id =>
        clients.authClient?.getApplicantProfile(
          { applicationId: id, userId: userIdByApplication.get(id) ?? '' },
          meta
        )
    ),
    lookupById<Rescue>(
      views.map(v => v.rescueId),
      id => clients.rescueClient?.get({ rescueId: id }, meta).then(r => r.rescue)
    ),
  ]);

  return views.map(v => {
    const pet = pets.get(v.petId);
    const user = applicants.get(v.id);
    const rescue = rescues.get(v.rescueId);
    return {
      ...v,
      userName: user ? fullName(user) : '',
      userEmail: user?.email ?? '',
      petName: pet?.name ?? '',
      petType: pet ? petTypeToken(pet.type) : '',
      petBreed: pet ? petBreedName(pet) : '',
      rescueName: rescue?.name ?? '',
    };
  });
}

// --- Helpers ---------------------------------------------------------

// Shape a draft gRPC response into the SPA's ApplicationDraftPayload.
// Both Get and Save responses carry these fields; expires_at is optional
// on the wire and surfaces as null when unset.
function draftToView(
  petId: string,
  res: { answersJson: string; updatedAt: string; expiresAt?: string }
): { petId: string; answers: unknown; updatedAt: string; expiresAt: string | null } {
  return {
    petId,
    answers: res.answersJson === '' ? {} : JSON.parse(res.answersJson),
    updatedAt: res.updatedAt,
    expiresAt: res.expiresAt ?? null,
  };
}

function headerUserId(req: FastifyRequest): string | undefined {
  const raw = (req.headers as Record<string, string | string[] | undefined>)['x-user-id'];
  return typeof raw === 'string' && raw.length > 0 ? raw : undefined;
}

// Every gRPC command response carries the updated Application; this should
// always be present after a successful call, but the proto field is
// optional, so guard it rather than assert. A plain Error (no grpc `code`)
// maps to 500 via handleGrpcError's default branch.
function requireApplication(application: Application | undefined): Application {
  if (application === undefined) {
    throw new Error('the service returned no application');
  }
  return application;
}

// Send the frontend view in the `{ data }` envelope. A successful write
// should leave the application in a frontend-visible state; if the view
// is null (e.g. it's still a draft — not a frontend write flow) we 500
// rather than emit a shape the SPA can't parse.
function sendView(
  reply: FastifyReply,
  application: Application | undefined,
  code = 200
): FastifyReply {
  const view = application ? applicationToView(application) : null;
  if (view === null) {
    return reply.code(500).send({ error: 'unexpected application state' });
  }
  return reply.code(code).send({ data: view });
}

// Enum parsers — accept the DB form ('passed', 'approved') AND the
// SCREAMING proto form ('HOME_VISIT_OUTCOME_PASSED'). Unknown coerces
// to UNSPECIFIED so the service's INVALID_ARGUMENT guard produces a
// clean 400.
function parseEnum<E extends Record<string, string | number>>(
  enumObj: E,
  prefix: string,
  fromJSON: (s: string) => number,
  unspecified: number,
  unrecognized: number,
  raw: string | undefined
): number {
  if (!raw) {
    return unspecified;
  }
  const upper = `${prefix}_${raw.toUpperCase()}`;
  const candidate = Object.values(enumObj).includes(upper as never) ? upper : raw;
  const out = fromJSON(candidate);
  return out === unrecognized ? unspecified : out;
}

function parseStatus(raw: string | undefined): ApplicationsV1.ApplicationStatus {
  return parseEnum(
    ApplicationsV1.ApplicationStatus,
    'APPLICATION_STATUS',
    ApplicationsV1.applicationStatusFromJSON,
    ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_UNSPECIFIED,
    ApplicationsV1.ApplicationStatus.UNRECOGNIZED,
    raw
  );
}

function parseHomeVisitOutcome(raw: string | undefined): ApplicationsV1.HomeVisitOutcome {
  return parseEnum(
    ApplicationsV1.HomeVisitOutcome,
    'HOME_VISIT_OUTCOME',
    ApplicationsV1.homeVisitOutcomeFromJSON,
    ApplicationsV1.HomeVisitOutcome.HOME_VISIT_OUTCOME_UNSPECIFIED,
    ApplicationsV1.HomeVisitOutcome.UNRECOGNIZED,
    raw
  );
}

// Bulk-update's per-item command dispatch (ADS-874). `status` (a terminal
// decision) wins when present; otherwise `stage` drives the matching
// workflow command. The frontend's 5-stage model (PENDING/REVIEWING/
// VISITING/DECIDING/RESOLVED) is coarser than the service's 9-state
// lifecycle, so `stage` maps onto the closest matching command — an
// out-of-order transition (e.g. `visiting` while still a draft) surfaces
// as the service's own FAILED_PRECONDITION rather than being pre-validated
// here.
async function applyBulkUpdate(
  client: ApplicationsClient,
  applicationId: string,
  updates: Record<string, unknown>,
  meta: Metadata
): Promise<void> {
  const status = updates.status as string | undefined;
  const notes = updates.notes as string | undefined;

  if (status === 'approved') {
    await client.approve({ applicationId, notes }, meta);
    return;
  }
  if (status === 'rejected') {
    await client.reject(
      { applicationId, reason: (updates.rejectionReason as string | undefined) ?? notes ?? '' },
      meta
    );
    return;
  }
  if (status === 'withdrawn') {
    await client.withdraw(
      { applicationId, reason: (updates.withdrawalReason as string | undefined) ?? notes },
      meta
    );
    return;
  }

  const stage = (updates.stage as string | undefined)?.toLowerCase();
  if (stage === 'reviewing') {
    await client.startReview({ applicationId, note: notes }, meta);
    return;
  }
  if (stage === 'visiting') {
    const scheduledAt = (updates.scheduledAt ?? updates.scheduledDate) as string | undefined;
    if (!scheduledAt) {
      throw new Error('scheduledAt is required to move an application to the visiting stage');
    }
    await client.scheduleHomeVisit({ applicationId, scheduledAt, note: notes }, meta);
    return;
  }
  if (stage === 'deciding') {
    await client.completeHomeVisit(
      {
        applicationId,
        outcome: parseHomeVisitOutcome(updates.outcome as string | undefined),
        notes,
      },
      meta
    );
    return;
  }

  throw new Error('updates must include a recognised status or stage transition');
}

// Per-item error message for the bulk-update response body. A gRPC error
// (has a `code`) mirrors handleGrpcError's 4xx-vs-5xx split — don't leak
// internal error text for server-side failures. A plain Error (no `code`)
// is one applyBulkUpdate raised itself before calling the client (e.g. a
// missing scheduledAt) — its message is ours to show, so surface it as-is.
function describeGrpcError(err: unknown): string {
  const grpcErr = err as { code?: number; details?: string; message?: string };
  if (grpcErr?.code === undefined) {
    return grpcErr?.message ?? 'internal_error';
  }
  const httpStatus = GRPC_TO_HTTP[grpcErr.code] || 500;
  if (httpStatus >= 500) {
    return 'internal_error';
  }
  return grpcErr?.details ?? grpcErr?.message ?? 'internal_error';
}
