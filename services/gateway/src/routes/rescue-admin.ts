// REST → gRPC translation for the admin rescue detail surface.
//
// app.admin's rescueService calls these per-rescue admin endpoints, none
// of which the gateway served (they 404'd):
//
//   PATCH /api/v1/admin/rescues/:rescueId/plan   → RescueService.UpdateRescuePlan
//   GET   /api/v1/rescues/:rescueId/analytics    → RescueService.GetRescueStatistics
//   POST  /api/v1/rescues/:rescueId/send-email   → RescueService.SendRescueEmail
//   POST  /api/v1/rescues/bulk-update            → RescueService.Verify (per id)
//   POST  /api/v1/rescues/:rescueId/verify       → RescueService.Verify (VERIFIED)
//   POST  /api/v1/rescues/:rescueId/reject       → RescueService.Verify (REJECTED)
//   GET   /api/v1/rescues/:rescueId/staff        → RescueService.ListStaffMembers
//   DELETE …/staff/:userId                       → RescueService.RemoveStaffMember
//   GET   /api/v1/rescues/:rescueId/invitations  → RescueService.ListRescueInvitations
//   POST  /api/v1/rescues/:rescueId/invitations  → RescueService.InviteStaff
//   DELETE …/invitations/:invitationId           → RescueService.CancelRescueInvitation
//
// The plural /api/v1/rescues/:id/{verify,reject} paths are what the admin
// SPA calls (the existing singular /api/v1/rescue/:id/verify in rescue.ts
// serves a different caller). Both reuse the one Verify RPC, which drives
// the whole VERIFIED / REJECTED / SUSPENDED lifecycle off `toStatus`.
//
// Authz is enforced at the handlers (admin.security.manage for the
// mutations, rescues.read for analytics); the gateway re-rate-limits and
// threads x-user-* metadata.
//
// The StaffTab cards show each member's name + email, which live in
// auth.users (the rescue StaffMember message carries only rescue-owned
// columns). The GET /staff route enriches each member via the auth client
// (parallel AdminGetUser — staff lists are small); a failed/absent lookup
// degrades to empty name fields rather than failing the whole list.

import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';

import {
  type AuthV1,
  RescueV1,
  type CreateStaffMemberRequest,
  type DeleteRescueRequest,
  type GetRescueStatisticsRequest,
  type InviteStaffRequest,
  type ListRescueInvitationsRequest,
  type ListRescuesRequest,
  type ListStaffMembersRequest,
  type SendRescueEmailRequest,
  type UpdateRescuePlanRequest,
  type UpdateStaffMemberRequest,
  type VerifyRescueRequest,
} from '@adopt-dont-shop/proto';

import type { AuthClient } from '../grpc-clients/auth-client.js';
import type { RescueClient } from '../grpc-clients/rescue-client.js';
import { invalidateRescueIdCache } from '../middleware/authenticate.js';
import { buildMetadata } from '../middleware/metadata.js';
import { handleGrpcError } from '../middleware/grpc-error.js';
import { buildPaginationEnvelope, parsePagination } from '../middleware/pagination.js';
import { BODY_BOUNDS } from './body-bounds.js';
import { mapWithConcurrency } from './reports.js';
import { rescueToView } from './rescue-view.js';
import {
  STAFF_ROLE_API_VALUES,
  staffRoleFromApi,
  staffRoleToApi,
  type StaffRoleApi,
} from './staff-role.js';

// ADS-1323: rescueIds fanned out one gRPC call per id with no cap — an
// unbounded array is a fan-out DoS vector, the same class of bug commit
// 08dc01a fixed for reports/execute.
const MAX_BULK_RESCUE_IDS = 100;
const BULK_RESCUE_CONCURRENCY_LIMIT = 5;

export type RescueAdminRoutesOptions = {
  client: RescueClient;
  // Optional — used only to enrich staff members with name/email. When
  // absent (or a lookup fails) those fields come back empty.
  authClient?: AuthClient;
};

const RL_READ = { max: 120, timeWindow: '1 minute' } as const;
const RL_WRITE = { max: 30, timeWindow: '1 minute' } as const;

// Bulk action → target lifecycle status. 'approve' and 'verify' are the
// same transition; 'suspend' parks the rescue.
const BULK_ACTION_STATUS: Record<string, RescueV1.RescueStatus> = {
  approve: RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED,
  verify: RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED,
  suspend: RescueV1.RescueStatus.RESCUE_STATUS_SUSPENDED,
};

// Admin datatable status filter → proto enum. 'all' (or unset) uses the
// all_statuses scope instead of a concrete filter.
const ADMIN_STATUS_FILTER: Record<string, RescueV1.RescueStatus> = {
  pending: RescueV1.RescueStatus.RESCUE_STATUS_PENDING,
  verified: RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED,
  suspended: RescueV1.RescueStatus.RESCUE_STATUS_SUSPENDED,
  inactive: RescueV1.RescueStatus.RESCUE_STATUS_INACTIVE,
  rejected: RescueV1.RescueStatus.RESCUE_STATUS_REJECTED,
};

// proto StaffMember + (optional) auth user → the SPA's StaffMember shape.
// firstName/lastName/email live in auth.users; empty when not enriched.
const staffMemberToView = (
  member: RescueV1.StaffMember,
  user?: AuthV1.User | undefined
): Record<string, unknown> => ({
  staffMemberId: member.staffMemberId,
  userId: member.userId,
  rescueId: member.rescueId,
  firstName: user?.firstName ?? '',
  lastName: user?.lastName ?? '',
  email: user?.email ?? '',
  title: member.title,
  isVerified: member.isVerified,
  isAdmin: member.isAdmin,
  addedAt: member.addedAt,
  addedBy: member.addedBy,
});

// Look up a single staff member's auth user for name/email enrichment,
// degrading to undefined (empty name/email) on any failure — the same
// tolerant behaviour the GET /staff list uses. No-op when authClient is
// absent (e.g. a partial test harness).
const enrichStaffUser = async (
  authClient: AuthClient | undefined,
  userId: string,
  metadata: ReturnType<typeof buildMetadata>
): Promise<AuthV1.User | undefined> => {
  if (!authClient) {
    return undefined;
  }
  return authClient
    .adminGetUser({ userId }, metadata)
    .then(r => r.user)
    .catch(() => undefined);
};

// proto Invitation → the SPA's StaffInvitation shape. Only pending (used =
// false) rows are listed, so status is 'pending' unless the TTL lapsed.
// The plain-text token is never surfaced here.
const invitationToView = (inv: RescueV1.Invitation): Record<string, unknown> => {
  const expired = Date.parse(inv.expiration) <= Date.now();
  return {
    invitationId: inv.invitationId,
    rescueId: inv.rescueId,
    email: inv.email,
    title: inv.title,
    role: staffRoleToApi(inv.role),
    status: expired ? 'expired' : 'pending',
    invitedBy: inv.invitedBy,
    createdAt: inv.createdAt,
    expiresAt: inv.expiration,
  };
};

export const registerRescueAdminRoutes = async (
  app: FastifyInstance,
  opts: RescueAdminRoutesOptions
): Promise<void> => {
  const { client, authClient } = opts;

  await app.register(rateLimit, { global: false });

  // GET /api/v1/admin/rescues — the admin dashboard datatable. Offset
  // paginated with a real total (so the shared DataTable renders "Page X of
  // Y" and gates Next), and defaults to the all-statuses scope so pending /
  // suspended rescues are visible for moderation. `status=<concrete>`
  // narrows to a single status.
  app.get(
    '/api/v1/admin/rescues',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['rescues'],
        summary: 'List rescues for the admin dashboard',
        querystring: {
          type: 'object',
          properties: {
            page: { type: 'string' },
            limit: { type: 'string' },
            status: { type: 'string' },
            search: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: { type: 'array', items: { type: 'object', additionalProperties: true } },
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
            properties: { success: { type: 'boolean' }, error: { type: 'string' } },
          },
        },
      },
    },
    async (req, reply) => {
      const q = req.query as Record<string, string | undefined>;
      const pagination = parsePagination(q, { page: 1, limit: 20 });
      if (!pagination.ok) {
        return reply.code(400).send({ success: false, error: pagination.error });
      }
      const status = q.status;
      const allStatuses = status === undefined || status === '' || status === 'all';
      const statusFilter =
        !allStatuses && status
          ? (ADMIN_STATUS_FILTER[status] ?? RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED)
          : RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED;
      const grpcReq: ListRescuesRequest = {
        page: pagination.page,
        limit: pagination.limit,
        allStatuses,
        statusFilter,
        ...(q.search !== undefined && q.search !== '' ? { nameSearch: q.search } : {}),
      };
      try {
        const res = await client.list(grpcReq, buildMetadata(req));
        return reply.send({
          success: true,
          data: res.rescues.map(rescueToView),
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

  // PATCH /api/v1/admin/rescues/:rescueId/plan
  app.patch<{
    Params: { rescueId: string };
    Body: { plan?: string; planExpiresAt?: string | null };
  }>(
    '/api/v1/admin/rescues/:rescueId/plan',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['rescues'],
        summary: "Update a rescue's subscription plan",
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' } },
          required: ['rescueId'],
        },
        body: {
          type: 'object',
          properties: { plan: BODY_BOUNDS.token, planExpiresAt: BODY_BOUNDS.token },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              message: { type: 'string' },
              data: { type: 'object', additionalProperties: true },
            },
          },
          400: {
            type: 'object',
            properties: { success: { type: 'boolean' }, error: { type: 'string' } },
          },
          500: {
            type: 'object',
            properties: { success: { type: 'boolean' }, error: { type: 'string' } },
          },
        },
      },
    },
    async (req, reply) => {
      const body = req.body ?? {};
      if (body.plan === undefined || body.plan === '') {
        return reply.code(400).send({ success: false, error: 'plan is required' });
      }
      const grpcReq: UpdateRescuePlanRequest = {
        rescueId: req.params.rescueId,
        plan: body.plan,
        planExpiresAt: body.planExpiresAt ?? undefined,
      };
      try {
        const res = await client.updateRescuePlan(grpcReq, buildMetadata(req));
        if (res.rescue === undefined) {
          return reply.code(500).send({ success: false, error: 'plan update returned no rescue' });
        }
        return reply.send({
          success: true,
          message: 'Rescue plan updated',
          data: rescueToView(res.rescue),
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // DELETE /api/v1/admin/rescues/:rescueId/plan-override
  // Removes the admin override so billing events drive the plan again.
  app.delete<{ Params: { rescueId: string } }>(
    '/api/v1/admin/rescues/:rescueId/plan-override',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['rescues'],
        summary: "Remove a rescue's plan override so billing drives the plan again",
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' } },
          required: ['rescueId'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              message: { type: 'string' },
              data: { type: 'object', additionalProperties: true },
            },
          },
          500: {
            type: 'object',
            properties: { success: { type: 'boolean' }, error: { type: 'string' } },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.clearRescuePlanOverride(
          { rescueId: req.params.rescueId },
          buildMetadata(req)
        );
        if (res.rescue === undefined) {
          return reply
            .code(500)
            .send({ success: false, error: 'plan override clear returned no rescue' });
        }
        return reply.send({
          success: true,
          message: 'Rescue plan override removed',
          data: rescueToView(res.rescue),
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // GET /api/v1/rescues/:rescueId/analytics
  app.get<{ Params: { rescueId: string } }>(
    '/api/v1/rescues/:rescueId/analytics',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['rescues'],
        summary: 'Get a rescue headline statistics',
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' } },
          required: ['rescueId'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: { type: 'object', additionalProperties: true },
            },
          },
          500: {
            type: 'object',
            properties: { success: { type: 'boolean' }, error: { type: 'string' } },
          },
        },
      },
    },
    async (req, reply) => {
      const grpcReq: GetRescueStatisticsRequest = { rescueId: req.params.rescueId };
      try {
        const res = await client.getRescueStatistics(grpcReq, buildMetadata(req));
        if (res.statistics === undefined) {
          return reply
            .code(500)
            .send({ success: false, error: 'analytics returned no statistics' });
        }
        return reply.send({ success: true, data: res.statistics });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // POST /api/v1/rescues/:rescueId/send-email
  app.post<{
    Params: { rescueId: string };
    Body: { templateId?: string; subject?: string; body?: string };
  }>(
    '/api/v1/rescues/:rescueId/send-email',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['rescues'],
        summary: 'Send an admin email to a rescue',
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' } },
          required: ['rescueId'],
        },
        body: {
          type: 'object',
          properties: {
            templateId: BODY_BOUNDS.token,
            subject: BODY_BOUNDS.name,
            body: BODY_BOUNDS.longText,
          },
        },
        response: {
          200: {
            type: 'object',
            properties: { success: { type: 'boolean' }, message: { type: 'string' } },
          },
          400: {
            type: 'object',
            properties: { success: { type: 'boolean' }, error: { type: 'string' } },
          },
        },
      },
    },
    async (req, reply) => {
      const body = req.body ?? {};
      const hasTemplate = body.templateId !== undefined && body.templateId !== '';
      const hasCustom = body.subject !== undefined && body.subject !== '';
      if (!hasTemplate && !hasCustom) {
        return reply.code(400).send({ success: false, error: 'templateId or subject is required' });
      }
      const grpcReq: SendRescueEmailRequest = {
        rescueId: req.params.rescueId,
        templateId: body.templateId,
        subject: body.subject,
        body: body.body,
      };
      try {
        await client.sendRescueEmail(grpcReq, buildMetadata(req));
        return reply.send({ success: true, message: 'Email queued' });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // POST /api/v1/rescues/bulk-update
  app.post<{ Body: { rescueIds?: string[]; action?: string; reason?: string } }>(
    '/api/v1/rescues/bulk-update',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['rescues'],
        summary: 'Bulk approve / suspend / verify rescues',
        body: {
          type: 'object',
          properties: {
            rescueIds: {
              type: 'array',
              items: BODY_BOUNDS.token,
              maxItems: MAX_BULK_RESCUE_IDS,
            },
            action: BODY_BOUNDS.token,
            reason: BODY_BOUNDS.longText,
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              message: { type: 'string' },
              data: {
                type: 'object',
                properties: { successCount: { type: 'integer' }, failedCount: { type: 'integer' } },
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
      const body = req.body ?? {};
      const ids = body.rescueIds ?? [];
      if (ids.length === 0) {
        return reply.code(400).send({ success: false, error: 'rescueIds is required' });
      }
      // Defence-in-depth backstop to the schema's maxItems: reject an
      // over-cap list before any gRPC fan-out fires.
      if (ids.length > MAX_BULK_RESCUE_IDS) {
        return reply.code(400).send({
          success: false,
          error: `rescueIds exceeds the maximum of ${MAX_BULK_RESCUE_IDS}`,
        });
      }
      const toStatus = body.action ? BULK_ACTION_STATUS[body.action] : undefined;
      if (toStatus === undefined) {
        return reply
          .code(400)
          .send({ success: false, error: 'action must be approve, suspend or verify' });
      }
      const metadata = buildMetadata(req);
      const verificationSource =
        toStatus === RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED
          ? RescueV1.RescueVerificationSource.RESCUE_VERIFICATION_SOURCE_MANUAL
          : undefined;

      // Bounded concurrency (ADS-1323) — mirrors reports.ts's mapWithConcurrency
      // fix for POST /reports/execute (commit 08dc01a): fan out at most
      // BULK_RESCUE_CONCURRENCY_LIMIT gRPC calls at once instead of firing
      // all of ids via Promise.all simultaneously.
      const results = await mapWithConcurrency(ids, BULK_RESCUE_CONCURRENCY_LIMIT, rescueId =>
        client.verify({ rescueId, toStatus, verificationSource }, metadata)
      );
      const successCount = results.filter(r => r.status === 'fulfilled').length;
      return reply.send({
        success: true,
        message: `Updated ${successCount} of ${ids.length} rescues`,
        data: { successCount, failedCount: ids.length - successCount },
      });
    }
  );

  // POST /api/v1/rescues/:rescueId/verify
  app.post<{ Params: { rescueId: string } }>(
    '/api/v1/rescues/:rescueId/verify',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['rescues'],
        summary: 'Verify a rescue',
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' } },
          required: ['rescueId'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              message: { type: 'string' },
              data: { type: 'object', additionalProperties: true },
            },
          },
          500: {
            type: 'object',
            properties: { success: { type: 'boolean' }, error: { type: 'string' } },
          },
        },
      },
    },
    async (req, reply) => {
      const grpcReq: VerifyRescueRequest = {
        rescueId: req.params.rescueId,
        toStatus: RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED,
        verificationSource: RescueV1.RescueVerificationSource.RESCUE_VERIFICATION_SOURCE_MANUAL,
      };
      try {
        const res = await client.verify(grpcReq, buildMetadata(req));
        if (res.rescue === undefined) {
          return reply.code(500).send({ success: false, error: 'verify returned no rescue' });
        }
        return reply.send({
          success: true,
          message: 'Rescue verified',
          data: rescueToView(res.rescue),
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // POST /api/v1/rescues/:rescueId/reject
  app.post<{ Params: { rescueId: string }; Body: { reason?: string } }>(
    '/api/v1/rescues/:rescueId/reject',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['rescues'],
        summary: 'Reject a rescue',
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' } },
          required: ['rescueId'],
        },
        body: { type: 'object', properties: { reason: BODY_BOUNDS.longText } },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              message: { type: 'string' },
              data: { type: 'object', additionalProperties: true },
            },
          },
          400: {
            type: 'object',
            properties: { success: { type: 'boolean' }, error: { type: 'string' } },
          },
          500: {
            type: 'object',
            properties: { success: { type: 'boolean' }, error: { type: 'string' } },
          },
        },
      },
    },
    async (req, reply) => {
      const reason = req.body?.reason;
      if (reason === undefined || reason === '') {
        return reply.code(400).send({ success: false, error: 'reason is required' });
      }
      const grpcReq: VerifyRescueRequest = {
        rescueId: req.params.rescueId,
        toStatus: RescueV1.RescueStatus.RESCUE_STATUS_REJECTED,
        failureReason: reason,
      };
      try {
        const res = await client.verify(grpcReq, buildMetadata(req));
        if (res.rescue === undefined) {
          return reply.code(500).send({ success: false, error: 'reject returned no rescue' });
        }
        return reply.send({
          success: true,
          message: 'Rescue rejected',
          data: rescueToView(res.rescue),
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // DELETE /api/v1/rescues/:rescueId — soft-delete a rescue. An optional
  // reason (from the request body) is threaded through to the audit trail.
  app.delete<{ Params: { rescueId: string }; Body: { reason?: string } }>(
    '/api/v1/rescues/:rescueId',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['rescues'],
        summary: 'Soft-delete a rescue (admin)',
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' } },
          required: ['rescueId'],
        },
        response: {
          200: {
            type: 'object',
            properties: { success: { type: 'boolean' }, message: { type: 'string' } },
          },
        },
      },
    },
    async (req, reply) => {
      // The body is optional on DELETE (the SPA omits it without a reason), and
      // a body schema would reject a request that has none, so the cap is
      // checked here instead of in the schema. It counts code points, as the
      // schema's maxLength does, not UTF-16 units.
      if ([...(req.body?.reason ?? '')].length > BODY_BOUNDS.longText.maxLength) {
        return reply.code(400).send({
          success: false,
          error: `reason exceeds the maximum of ${BODY_BOUNDS.longText.maxLength} characters`,
        });
      }
      const grpcReq: DeleteRescueRequest = {
        rescueId: req.params.rescueId,
        reason: req.body?.reason,
      };
      try {
        await client.delete(grpcReq, buildMetadata(req));
        return reply.send({ success: true, message: 'Rescue deleted' });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // GET /api/v1/rescues/:rescueId/staff — staff list, name/email enriched.
  app.get<{ Params: { rescueId: string } }>(
    '/api/v1/rescues/:rescueId/staff',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['rescues'],
        summary: 'List a rescue staff members (admin)',
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' } },
          required: ['rescueId'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: { type: 'array', items: { type: 'object', additionalProperties: true } },
              pagination: { type: 'object', additionalProperties: true },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const metadata = buildMetadata(req);
      const grpcReq: ListStaffMembersRequest = { rescueId: req.params.rescueId };
      try {
        const res = await client.listStaffMembers(grpcReq, metadata);
        const members = res.staffMembers;
        // Enrich each member with name/email from auth.users. Lookups run
        // in parallel and degrade to empty fields on failure so a single
        // missing user never fails the whole list.
        const users = authClient
          ? await Promise.all(
              members.map(m =>
                authClient
                  .adminGetUser({ userId: m.userId }, metadata)
                  .then(r => r.user)
                  .catch(() => undefined)
              )
            )
          : members.map(() => undefined);
        const data = members.map((m, i) => staffMemberToView(m, users[i]));
        return reply.send({
          success: true,
          data,
          pagination: {
            page: 1,
            limit: data.length,
            total: data.length,
            totalPages: 1,
          },
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // POST /api/v1/rescues/:rescueId/staff — add an EXISTING auth user as a
  // staff member (RescueService.CreateStaffMember). The SPA sends
  // { userId, title? } (apps/rescue staffService NewStaffMember /
  // apps/admin AddStaffPayload). Inviting a NOT-yet-registered person by
  // email is a different flow (POST …/staff/invite → InviteStaff).
  app.post<{ Params: { rescueId: string }; Body: { userId?: string; title?: string } }>(
    '/api/v1/rescues/:rescueId/staff',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['rescues'],
        summary: 'Add an existing user as a staff member (admin)',
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' } },
          required: ['rescueId'],
        },
        body: {
          type: 'object',
          properties: { userId: BODY_BOUNDS.token, title: BODY_BOUNDS.name },
          required: ['userId'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              message: { type: 'string' },
              data: { type: 'object', additionalProperties: true },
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
      const metadata = buildMetadata(req);
      const body = (req.body ?? {}) as { userId?: string; title?: string };
      if (!body.userId) {
        return reply.code(400).send({ success: false, error: 'userId is required' });
      }
      const grpcReq: CreateStaffMemberRequest = {
        rescueId: req.params.rescueId,
        userId: body.userId,
        title: body.title,
      };
      try {
        const res = await client.createStaffMember(grpcReq, metadata);
        const member = res.staffMember;
        if (member === undefined) {
          return reply
            .code(500)
            .send({ success: false, error: 'createStaffMember returned no member' });
        }
        const user = await enrichStaffUser(authClient, member.userId, metadata);
        return reply.send({
          success: true,
          message: 'Staff member added',
          data: staffMemberToView(member, user),
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // PUT /api/v1/rescues/:rescueId/staff/:userId — update a staff member's
  // editable fields (title) (RescueService.UpdateStaffMember).
  app.put<{ Params: { rescueId: string; userId: string }; Body: { title?: string } }>(
    '/api/v1/rescues/:rescueId/staff/:userId',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['rescues'],
        summary: 'Update a staff member (admin)',
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' }, userId: { type: 'string' } },
          required: ['rescueId', 'userId'],
        },
        body: {
          type: 'object',
          properties: { title: BODY_BOUNDS.name },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              message: { type: 'string' },
              data: { type: 'object', additionalProperties: true },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const metadata = buildMetadata(req);
      const body = (req.body ?? {}) as { title?: string };
      const grpcReq: UpdateStaffMemberRequest = {
        rescueId: req.params.rescueId,
        userId: req.params.userId,
        title: body.title,
      };
      try {
        const res = await client.updateStaffMember(grpcReq, metadata);
        const member = res.staffMember;
        if (member === undefined) {
          return reply
            .code(500)
            .send({ success: false, error: 'updateStaffMember returned no member' });
        }
        const user = await enrichStaffUser(authClient, member.userId, metadata);
        return reply.send({
          success: true,
          message: 'Staff member updated',
          data: staffMemberToView(member, user),
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // PATCH /api/v1/rescues/:rescueId/staff/:userId/admin — promote a staff member to
  // rescue admin, or demote them (RescueService.SetStaffAdmin, #2451). The service
  // checks the caller (an admin of that rescue, or a platform admin) and refuses to
  // demote the last admin. On success the target's cached membership is dropped so
  // the new admin permissions apply on their next request.
  app.patch<{ Params: { rescueId: string; userId: string }; Body: { isAdmin?: unknown } }>(
    '/api/v1/rescues/:rescueId/staff/:userId/admin',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['rescues'],
        summary: 'Make a staff member a rescue admin, or remove the role',
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' }, userId: { type: 'string' } },
          required: ['rescueId', 'userId'],
        },
        // Deliberately untyped: schema coercion would turn null into false, which would demote
        // the member. The handler requires a real boolean.
        body: {
          type: 'object',
          properties: { isAdmin: {} },
          required: ['isAdmin'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              message: { type: 'string' },
              data: { type: 'object', additionalProperties: true },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const isAdmin = req.body?.isAdmin;
      if (typeof isAdmin !== 'boolean') {
        return reply.code(400).send({ success: false, error: 'isAdmin must be true or false' });
      }
      const metadata = buildMetadata(req);
      try {
        const res = await client.setStaffAdmin(
          { rescueId: req.params.rescueId, userId: req.params.userId, isAdmin },
          metadata
        );
        const member = res.staffMember;
        if (member === undefined) {
          return reply
            .code(500)
            .send({ success: false, error: 'setStaffAdmin returned no member' });
        }
        invalidateRescueIdCache(member.userId);
        const user = await enrichStaffUser(authClient, member.userId, metadata);
        return reply.send({
          success: true,
          message: isAdmin
            ? 'Staff member made a rescue admin'
            : 'Staff member is no longer a rescue admin',
          data: staffMemberToView(member, user),
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // DELETE /api/v1/rescues/:rescueId/staff/:userId
  app.delete<{ Params: { rescueId: string; userId: string } }>(
    '/api/v1/rescues/:rescueId/staff/:userId',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['rescues'],
        summary: 'Remove a staff member from a rescue (admin)',
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' }, userId: { type: 'string' } },
          required: ['rescueId', 'userId'],
        },
        response: {
          200: {
            type: 'object',
            properties: { success: { type: 'boolean' }, message: { type: 'string' } },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        await client.removeStaffMember(
          { rescueId: req.params.rescueId, userId: req.params.userId },
          buildMetadata(req)
        );
        return reply.send({ success: true, message: 'Staff member removed' });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // GET /api/v1/rescues/:rescueId/invitations — pending invitations.
  app.get<{ Params: { rescueId: string } }>(
    '/api/v1/rescues/:rescueId/invitations',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['rescues'],
        summary: 'List a rescue pending staff invitations (admin)',
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' } },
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
      const grpcReq: ListRescueInvitationsRequest = { rescueId: req.params.rescueId };
      try {
        const res = await client.listRescueInvitations(grpcReq, buildMetadata(req));
        return reply.send({ success: true, data: res.invitations.map(invitationToView) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // POST /api/v1/rescues/:rescueId/invitations — invite a staff member.
  app.post<{
    Params: { rescueId: string };
    Body: { email?: string; title?: string; role?: StaffRoleApi };
  }>(
    '/api/v1/rescues/:rescueId/invitations',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['rescues'],
        summary: 'Invite a staff member to a rescue (admin)',
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' } },
          required: ['rescueId'],
        },
        body: {
          type: 'object',
          properties: {
            email: BODY_BOUNDS.email,
            title: BODY_BOUNDS.name,
            role: { type: 'string', enum: [...STAFF_ROLE_API_VALUES] },
          },
        },
        response: {
          201: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              message: { type: 'string' },
              data: { type: 'object', additionalProperties: true },
            },
          },
          400: {
            type: 'object',
            properties: { success: { type: 'boolean' }, error: { type: 'string' } },
          },
          500: {
            type: 'object',
            properties: { success: { type: 'boolean' }, error: { type: 'string' } },
          },
        },
      },
    },
    async (req, reply) => {
      const body = req.body ?? {};
      if (body.email === undefined || body.email === '') {
        return reply.code(400).send({ success: false, error: 'email is required' });
      }
      const grpcReq: InviteStaffRequest = {
        rescueId: req.params.rescueId,
        email: body.email,
        title: body.title,
        role: staffRoleFromApi(body.role),
      };
      try {
        const res = await client.inviteStaff(grpcReq, buildMetadata(req));
        if (res.invitation === undefined) {
          return reply.code(500).send({ success: false, error: 'invite returned no invitation' });
        }
        return reply.code(201).send({
          success: true,
          message: 'Invitation sent',
          data: invitationToView(res.invitation),
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // DELETE /api/v1/rescues/:rescueId/invitations/:invitationId
  app.delete<{ Params: { rescueId: string; invitationId: string } }>(
    '/api/v1/rescues/:rescueId/invitations/:invitationId',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['rescues'],
        summary: 'Cancel a pending staff invitation (admin)',
        params: {
          type: 'object',
          properties: { rescueId: { type: 'string' }, invitationId: { type: 'string' } },
          required: ['rescueId', 'invitationId'],
        },
        response: {
          200: {
            type: 'object',
            properties: { success: { type: 'boolean' }, message: { type: 'string' } },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        await client.cancelRescueInvitation(
          { rescueId: req.params.rescueId, invitationId: req.params.invitationId },
          buildMetadata(req)
        );
        return reply.send({ success: true, message: 'Invitation cancelled' });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );
};
