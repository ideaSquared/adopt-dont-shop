// gRPC handlers for foster and volunteer recruitment applications (#1920).
//
//   - SubmitRecruitmentApplication is self-scoped: any signed-in user, no
//     permission. The rescue must have switched that kind on (default off).
//   - ListMyRecruitmentApplications is self-scoped too: it lists only the
//     caller's own applications, so an applicant can see what they applied for.
//   - List / Decide are staff operations gated in the handler with `foster.read`
//     / `foster.update` scoped to the application's rescue, so staff of another
//     rescue cannot see or decide them.
//   - SetRecruitmentAcceptance is the per-rescue opt-in switch, gated on
//     `rescues.update` for that rescue.
//   - An approved volunteer gets a recorded status only: no role, permission or
//     staff membership is granted here.
//   - Every state change runs in withTransaction and publishes its domain event
//     plus `rescue.actionTaken` on commit. Answers are free text from the
//     applicant, so they never go into events or the audit payload.

import { randomUUID } from 'node:crypto';

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import {
  FOSTER_READ,
  FOSTER_UPDATE,
  RESCUE_SETTINGS_UPDATE,
  type RescueId,
} from '@adopt-dont-shop/lib.types';
import {
  RescueV1,
  type DecideRecruitmentApplicationRequest,
  type DecideRecruitmentApplicationResponse,
  type ListMyRecruitmentApplicationsRequest,
  type ListMyRecruitmentApplicationsResponse,
  type ListRecruitmentApplicationsRequest,
  type ListRecruitmentApplicationsResponse,
  type RecruitmentApplication,
  type SetRecruitmentAcceptanceRequest,
  type SetRecruitmentAcceptanceResponse,
  type SubmitRecruitmentApplicationRequest,
  type SubmitRecruitmentApplicationResponse,
} from '@adopt-dont-shop/proto';
import { z } from 'zod';

import { rescueActionTaken } from './audit.js';
import { createFosterProfileOnApproval } from './foster-profile-handlers.js';
import { HandlerError, type HandlerDeps } from './handlers.js';
import { parseRecruitmentAnswers } from './recruitment-answers.js';

const LIST_LIMIT = 200;
const MAX_DECISION_NOTE_LENGTH = 500;

type RecruitmentKind = 'foster' | 'volunteer';
type RecruitmentStatus = 'submitted' | 'approved' | 'declined' | 'withdrawn';

type RecruitmentRow = {
  application_id: string;
  rescue_id: string;
  user_id: string;
  kind: RecruitmentKind;
  status: RecruitmentStatus;
  answers: Record<string, unknown>;
  decided_by: string | null;
  decided_at: Date | null;
  decision_note: string | null;
  created_at: Date;
  updated_at: Date;
};

const SELECT_COLUMNS = `application_id, rescue_id, user_id, kind, status, answers, decided_by,
  decided_at, decision_note, created_at, updated_at`;

const KIND_TO_PROTO: Record<RecruitmentKind, RescueV1.RecruitmentKind> = {
  foster: RescueV1.RecruitmentKind.RECRUITMENT_KIND_FOSTER,
  volunteer: RescueV1.RecruitmentKind.RECRUITMENT_KIND_VOLUNTEER,
};

const STATUS_TO_PROTO: Record<RecruitmentStatus, RescueV1.RecruitmentStatus> = {
  submitted: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_SUBMITTED,
  approved: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_APPROVED,
  declined: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_DECLINED,
  withdrawn: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_WITHDRAWN,
};

const kindFromProto = (kind: RescueV1.RecruitmentKind): RecruitmentKind | null => {
  switch (kind) {
    case RescueV1.RecruitmentKind.RECRUITMENT_KIND_FOSTER:
      return 'foster';
    case RescueV1.RecruitmentKind.RECRUITMENT_KIND_VOLUNTEER:
      return 'volunteer';
    default:
      return null;
  }
};

const statusFromProto = (status: RescueV1.RecruitmentStatus): RecruitmentStatus | null => {
  switch (status) {
    case RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_SUBMITTED:
      return 'submitted';
    case RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_APPROVED:
      return 'approved';
    case RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_DECLINED:
      return 'declined';
    case RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_WITHDRAWN:
      return 'withdrawn';
    default:
      return null;
  }
};

const rowToProto = (row: RecruitmentRow): RecruitmentApplication => ({
  applicationId: row.application_id,
  rescueId: row.rescue_id,
  userId: row.user_id,
  kind: KIND_TO_PROTO[row.kind],
  status: STATUS_TO_PROTO[row.status],
  answersJson: JSON.stringify(row.answers),
  decidedBy: row.decided_by ?? undefined,
  decidedAt: row.decided_at?.toISOString(),
  decisionNote: row.decision_note ?? undefined,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

const requireId = (value: string, field: string): string => {
  if (!z.guid().safeParse(value).success) {
    throw new HandlerError('INVALID_ARGUMENT', `${field} must be a valid id`);
  }
  return value;
};

// --- SubmitRecruitmentApplication ------------------------------------

export async function submitRecruitmentApplication(
  deps: HandlerDeps,
  principal: Principal,
  req: SubmitRecruitmentApplicationRequest
): Promise<SubmitRecruitmentApplicationResponse> {
  const rescueId = requireId(req.rescueId, 'rescue_id');
  const kind = kindFromProto(req.kind);
  if (!kind) {
    throw new HandlerError('INVALID_ARGUMENT', 'kind is required');
  }
  const answers = parseRecruitmentAnswers(req.answersJson);
  const applicationId = randomUUID();

  const row = await withTransaction(deps, async ({ client, publish }) => {
    const rescue = await client.query<{
      accepts_foster_applications: boolean;
      accepts_volunteer_applications: boolean;
    }>(
      `SELECT accepts_foster_applications, accepts_volunteer_applications
         FROM rescue.rescues
        WHERE rescue_id = $1 AND deleted_at IS NULL`,
      [rescueId]
    );
    if (!rescue.rows[0]) {
      throw new HandlerError('NOT_FOUND', 'rescue not found');
    }
    const accepting =
      kind === 'foster'
        ? rescue.rows[0].accepts_foster_applications
        : rescue.rows[0].accepts_volunteer_applications;
    if (!accepting) {
      throw new HandlerError('FAILED_PRECONDITION', `rescue is not accepting ${kind} applications`);
    }

    // The partial unique index on (rescue, user, kind) for live applications
    // makes the second concurrent submit a no-op, which we report as a conflict.
    const inserted = await client.query<RecruitmentRow>(
      `INSERT INTO rescue.recruitment_applications
         (application_id, rescue_id, user_id, kind, status, answers)
       VALUES ($1, $2, $3, $4, 'submitted', $5)
       ON CONFLICT DO NOTHING
       RETURNING ${SELECT_COLUMNS}`,
      [applicationId, rescueId, principal.userId, kind, JSON.stringify(answers)]
    );
    const created = inserted.rows[0];
    if (!created) {
      throw new HandlerError(
        'ALREADY_EXISTS',
        `you already have a ${kind} application for this rescue`
      );
    }

    publish({
      type: 'rescue.recruitmentApplicationSubmitted',
      id: `rescue.recruitmentApplicationSubmitted.${applicationId}`,
      payload: {
        applicationId,
        rescueId,
        userId: principal.userId,
        kind,
        submittedAt: created.created_at.toISOString(),
      },
    });
    publish(
      rescueActionTaken(applicationId, {
        aggregateType: 'recruitment_application',
        aggregateId: applicationId,
        action: 'submit',
        actorUserId: principal.userId,
        details: { rescueId, kind },
      })
    );
    return created;
  });

  return { application: rowToProto(row) };
}

// --- ListRecruitmentApplications -------------------------------------

export async function listRecruitmentApplications(
  deps: HandlerDeps,
  principal: Principal,
  req: ListRecruitmentApplicationsRequest
): Promise<ListRecruitmentApplicationsResponse> {
  const rescueId = requireId(req.rescueId, 'rescue_id');
  if (!requirePermission(principal, FOSTER_READ, { rescueId: rescueId as RescueId })) {
    throw new HandlerError('PERMISSION_DENIED', `'${FOSTER_READ}' required for this rescue`);
  }

  const params: unknown[] = [rescueId];
  const conditions = ['rescue_id = $1'];
  const kind = kindFromProto(req.kindFilter);
  if (kind) {
    params.push(kind);
    conditions.push(`kind = $${params.length}`);
  }
  const status = statusFromProto(req.statusFilter);
  if (status) {
    params.push(status);
    conditions.push(`status = $${params.length}`);
  }
  params.push(LIST_LIMIT);

  const res = await deps.pool.query<RecruitmentRow>(
    `SELECT ${SELECT_COLUMNS} FROM rescue.recruitment_applications
      WHERE ${conditions.join(' AND ')}
      ORDER BY created_at DESC
      LIMIT $${params.length}`,
    params
  );
  return { applications: res.rows.map(rowToProto) };
}

// --- ListMyRecruitmentApplications -----------------------------------

export async function listMyRecruitmentApplications(
  deps: HandlerDeps,
  principal: Principal,
  req: ListMyRecruitmentApplicationsRequest
): Promise<ListMyRecruitmentApplicationsResponse> {
  const rescueId = req.rescueId === undefined ? null : requireId(req.rescueId, 'rescue_id');
  const params: unknown[] = rescueId ? [principal.userId, rescueId] : [principal.userId];
  const rescueCondition = rescueId ? ' AND rescue_id = $2' : '';
  params.push(LIST_LIMIT);

  const res = await deps.pool.query<RecruitmentRow>(
    `SELECT ${SELECT_COLUMNS} FROM rescue.recruitment_applications
      WHERE user_id = $1${rescueCondition}
      ORDER BY created_at DESC
      LIMIT $${params.length}`,
    params
  );
  return { applications: res.rows.map(rowToProto) };
}

// --- DecideRecruitmentApplication ------------------------------------

export async function decideRecruitmentApplication(
  deps: HandlerDeps,
  principal: Principal,
  req: DecideRecruitmentApplicationRequest
): Promise<DecideRecruitmentApplicationResponse> {
  const applicationId = requireId(req.applicationId, 'application_id');
  const decision = statusFromProto(req.decision);
  if (decision !== 'approved' && decision !== 'declined') {
    throw new HandlerError('INVALID_ARGUMENT', 'decision must be approved or declined');
  }
  const note = req.decisionNote?.trim() || null;
  if (note && note.length > MAX_DECISION_NOTE_LENGTH) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `decision_note must be at most ${MAX_DECISION_NOTE_LENGTH} characters`
    );
  }

  const row = await withTransaction(deps, async ({ client, publish }) => {
    const existing = await client.query<RecruitmentRow>(
      `SELECT ${SELECT_COLUMNS} FROM rescue.recruitment_applications
        WHERE application_id = $1
        FOR UPDATE`,
      [applicationId]
    );
    const current = existing.rows[0];
    if (!current) {
      throw new HandlerError('NOT_FOUND', 'recruitment application not found');
    }
    if (!requirePermission(principal, FOSTER_UPDATE, { rescueId: current.rescue_id as RescueId })) {
      throw new HandlerError('PERMISSION_DENIED', `'${FOSTER_UPDATE}' required for this rescue`);
    }
    if (current.status !== 'submitted') {
      throw new HandlerError('FAILED_PRECONDITION', `application is already ${current.status}`);
    }

    const updated = await client.query<RecruitmentRow>(
      `UPDATE rescue.recruitment_applications
          SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4,
              updated_at = now()
        WHERE application_id = $1
        RETURNING ${SELECT_COLUMNS}`,
      [applicationId, decision, principal.userId, note]
    );
    const decided = updated.rows[0];
    if (!decided) {
      throw new HandlerError('INTERNAL', 'recruitment application update returned no rows');
    }

    publish({
      type: 'rescue.recruitmentApplicationDecided',
      id: `rescue.recruitmentApplicationDecided.${applicationId}`,
      payload: {
        applicationId,
        rescueId: decided.rescue_id,
        userId: decided.user_id,
        kind: decided.kind,
        status: decision,
        decidedAt: decided.decided_at?.toISOString(),
      },
    });
    publish(
      rescueActionTaken(applicationId, {
        aggregateType: 'recruitment_application',
        aggregateId: applicationId,
        action: decision === 'approved' ? 'approve' : 'reject',
        actorUserId: principal.userId,
        details: { rescueId: decided.rescue_id, kind: decided.kind, status: decision },
      })
    );

    // Approving a foster is what gives them a profile; no one else has one.
    if (
      decision === 'approved' &&
      decided.kind === 'foster' &&
      (await createFosterProfileOnApproval(client, {
        rescueId: decided.rescue_id,
        userId: decided.user_id,
        answers: decided.answers,
      }))
    ) {
      publish(
        rescueActionTaken(applicationId, {
          aggregateType: 'foster_profile',
          aggregateId: decided.user_id,
          action: 'create',
          actorUserId: principal.userId,
          details: { rescueId: decided.rescue_id, applicationId },
        })
      );
    }
    return decided;
  });

  return { application: rowToProto(row) };
}

// --- SetRecruitmentAcceptance ----------------------------------------

export async function setRecruitmentAcceptance(
  deps: HandlerDeps,
  principal: Principal,
  req: SetRecruitmentAcceptanceRequest
): Promise<SetRecruitmentAcceptanceResponse> {
  const rescueId = requireId(req.rescueId, 'rescue_id');
  if (
    req.acceptsFosterApplications === undefined &&
    req.acceptsVolunteerApplications === undefined
  ) {
    throw new HandlerError('INVALID_ARGUMENT', 'at least one switch is required');
  }
  if (!requirePermission(principal, RESCUE_SETTINGS_UPDATE, { rescueId: rescueId as RescueId })) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${RESCUE_SETTINGS_UPDATE}' required for this rescue`
    );
  }

  return withTransaction(deps, async ({ client, publish }) => {
    const res = await client.query<{
      accepts_foster_applications: boolean;
      accepts_volunteer_applications: boolean;
    }>(
      `UPDATE rescue.rescues
          SET accepts_foster_applications = COALESCE($2, accepts_foster_applications),
              accepts_volunteer_applications = COALESCE($3, accepts_volunteer_applications),
              updated_at = now()
        WHERE rescue_id = $1 AND deleted_at IS NULL
        RETURNING accepts_foster_applications, accepts_volunteer_applications`,
      [rescueId, req.acceptsFosterApplications ?? null, req.acceptsVolunteerApplications ?? null]
    );
    const row = res.rows[0];
    if (!row) {
      throw new HandlerError('NOT_FOUND', 'rescue not found');
    }

    publish(
      rescueActionTaken(randomUUID(), {
        aggregateType: 'rescue',
        aggregateId: rescueId,
        action: 'update',
        actorUserId: principal.userId,
        details: {
          acceptsFosterApplications: row.accepts_foster_applications,
          acceptsVolunteerApplications: row.accepts_volunteer_applications,
        },
      })
    );
    return {
      acceptsFosterApplications: row.accepts_foster_applications,
      acceptsVolunteerApplications: row.accepts_volunteer_applications,
    };
  });
}
