// gRPC handler implementations for ApplicationService — batch 2.
//
// Phase 5.3b — the review / home-visit / decision lifecycle:
// StartReview, ScheduleHomeVisit, CompleteHomeVisit, Approve, Reject,
// Withdraw, MarkAdopted. Draft handlers shipped in #930 (and share the
// runCommand machinery from command-runner.ts).
//
// State machine (from the pure domain in #879):
//   submitted → under_review → home_visit_scheduled →
//   home_visit_completed → approved | rejected | withdrawn → adopted
//
// Authz:
//   - The review/visit/decision actions are rescue-staff operations —
//     gate on APPLICATIONS_PROCESS (review/visit) /
//     APPLICATIONS_APPROVE / APPLICATIONS_REJECT.
//   - Withdraw is adopter-OR-staff (an adopter withdraws their own
//     application; staff can withdraw on their behalf). Gated on
//     APPLICATIONS_UPDATE.
//   - MarkAdopted is a staff action (the pet was collected) — gate on
//     APPLICATIONS_APPROVE.
//
// Every handler is `(deps, principal, request) → Promise<response>`
// and routes through runCommand: load → handle → append → project →
// publish-after-commit.

import { randomUUID } from 'node:crypto';

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import {
  APPLICATIONS_APPROVE,
  APPLICATIONS_PROCESS,
  APPLICATIONS_REJECT,
  APPLICATIONS_UPDATE,
  type Permission,
} from '@adopt-dont-shop/lib.types';
import {
  type ApproveRequest,
  type ApproveResponse,
  type CompleteHomeVisitRequest,
  type CompleteHomeVisitResponse,
  type MarkAdoptedRequest,
  type MarkAdoptedResponse,
  type RejectRequest,
  type RejectResponse,
  type ScheduleHomeVisitRequest,
  type ScheduleHomeVisitResponse,
  type StartReviewRequest,
  type StartReviewResponse,
  type WithdrawRequest,
  type WithdrawResponse,
} from '@adopt-dont-shop/proto';
import type { PoolClient } from 'pg';

import type { ApplicationCommand, HomeVisitOutcome } from '../domain/index.js';

import { HandlerError, type HandlerDeps } from './adapter.js';
import { seesStaffDetail, toAdopterApplication } from './adopter-view.js';
import { isAgreementReady } from './agreement-ready.js';
import { homeVisitActionTaken } from './audit.js';
import { createCheckInsForAdoption } from './check-in-handlers.js';
import {
  requireOwnerOrRescueScope,
  requireRescueScope,
  runCommand,
  type PublishEnvelope,
} from './command-runner.js';
import { homeVisitOutcomeToDb } from './enum-map.js';
import { loadAggregate } from './event-store.js';
import { resolveScheduleFormat, type VisitFormat } from './home-visit-format.js';
import { requireRescueStaffMember } from './home-visit-handlers.js';
import type { RescueClient } from './rescue-client.js';
import { stateToProto } from './state-mapper.js';
import { inviteOnSlotFreed, type SlotFreedDeps } from './waitlist-invites.js';

function ensure(principal: Principal, permission: Permission): void {
  if (!requirePermission(principal, permission)) {
    throw new HandlerError('PERMISSION_DENIED', `'${permission}' required`);
  }
}

// approve, reject and withdraw all move an application out of the open statuses, which may free
// a slot on a capped pet (#1918). With `slotFreed` they hand it to the next waitlisted adopter
// in the same transaction; without it (a bare handler call) the waitlist is left alone.
function inviteNextOnCommit(slotFreed: SlotFreedDeps | undefined) {
  return slotFreed === undefined
    ? undefined
    : async (client: PoolClient, s: { petId: string }, publish: (evt: PublishEnvelope) => void) =>
        inviteOnSlotFreed(slotFreed, client, publish, s.petId);
}

function requireApplicationId(applicationId: string | undefined): string {
  if (applicationId === undefined || applicationId === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'application_id is required');
  }
  return applicationId;
}

// --- StartReview -----------------------------------------------------

export async function startReview(
  deps: HandlerDeps,
  principal: Principal,
  req: StartReviewRequest
): Promise<StartReviewResponse> {
  ensure(principal, APPLICATIONS_PROCESS);
  const id = requireApplicationId(req.applicationId);

  const command: ApplicationCommand = {
    type: 'startReview',
    actorUserId: principal.userId,
    note: req.note ?? null,
    at: new Date().toISOString(),
  };

  const state = await runCommand(
    deps,
    id,
    command,
    principal.userId,
    s => ({
      type: 'applications.reviewStarted',
      id,
      payload: { applicationId: id, reviewerId: principal.userId, rescueId: s.rescueId },
    }),
    s => requireRescueScope(principal, APPLICATIONS_PROCESS, s)
  );

  return { application: stateToProto(state) };
}

// --- ScheduleHomeVisit -----------------------------------------------

export async function scheduleHomeVisit(
  deps: HandlerDeps,
  principal: Principal,
  req: ScheduleHomeVisitRequest,
  rescueClient: RescueClient
): Promise<ScheduleHomeVisitResponse> {
  ensure(principal, APPLICATIONS_PROCESS);
  const id = requireApplicationId(req.applicationId);
  if (req.scheduledAt === undefined || req.scheduledAt === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'scheduled_at is required');
  }

  // Normalised before any write, so the event, the published payload and the
  // home_visits row all carry the same instant.
  const scheduledAt = toUtcInstant(req.scheduledAt);

  // Validate before any write. null = the caller did not touch type/mode/link.
  const format = resolveScheduleFormat(req);

  // Checked before any write too, so a refused checker leaves no visit behind. An empty string
  // means "not supplied", as it does for the format fields.
  const assignedStaff = req.assignedStaff === '' ? undefined : req.assignedStaff;
  if (assignedStaff !== undefined) {
    const current = await loadAggregate(deps.pool, id);
    if (current.version === 0) {
      throw new HandlerError('NOT_FOUND', `application ${id} not found`);
    }
    requireRescueScope(principal, APPLICATIONS_PROCESS, current);
    await requireRescueStaffMember(rescueClient, principal, current.rescueId, assignedStaff);
  }

  // Decision (approved on #1928): a meet-and-greet never changes the
  // application status. Only a home_check drives the aggregate's
  // home_visit_scheduled transition; a meet-and-greet writes the granular
  // home_visits row alone.
  if (format?.visitType === 'meet_and_greet') {
    const state = await loadAggregate(deps.pool, id);
    if (state.version === 0) {
      throw new HandlerError('NOT_FOUND', `application ${id} not found`);
    }
    requireRescueScope(principal, APPLICATIONS_PROCESS, state);
    if (state.status === 'draft') {
      throw new HandlerError('PERMISSION_DENIED', 'application is a draft');
    }
    const visitId = await ensureHomeVisitRow(
      deps,
      id,
      scheduledAt,
      req.note ?? null,
      principal.userId,
      format
    );
    await assignChecker(deps, principal, state, visitId, assignedStaff);
    return { application: stateToProto(state) };
  }

  const command: ApplicationCommand = {
    type: 'scheduleHomeVisit',
    scheduledAt,
    actorUserId: principal.userId,
    note: req.note ?? null,
    at: new Date().toISOString(),
  };

  const state = await runCommand(
    deps,
    id,
    command,
    principal.userId,
    s => ({
      type: 'applications.homeVisitScheduled',
      id,
      payload: {
        applicationId: id,
        adopterId: s.adopterId,
        rescueId: s.rescueId,
        scheduledAt,
      },
    }),
    s => requireRescueScope(principal, APPLICATIONS_PROCESS, s)
  );

  // ADS-1152: seed/refresh the granular home_visits row so UpdateHomeVisit
  // (home-visit-handlers.ts) has something to drive. Runs outside the
  // aggregate's transaction — same auxiliary-table convention as
  // document-handlers.ts.
  const visitId = await ensureHomeVisitRow(
    deps,
    id,
    scheduledAt,
    req.note ?? null,
    principal.userId,
    format
  );
  await assignChecker(deps, principal, state, visitId, assignedStaff);

  return { application: stateToProto(state) };
}

// Upsert the application's active (scheduled | in_progress) home_visits
// row of the same visit_type from a ScheduleHomeVisit call. Updates the
// existing row's date/time when one is already open (a reschedule via the
// coarse RPC); otherwise inserts a fresh row + its opening transitions-log
// entry. `format` (type / mode / link) is written only when the caller
// supplied one, as a follow-up UPDATE so the default path's SQL is unchanged.
async function ensureHomeVisitRow(
  deps: HandlerDeps,
  applicationId: string,
  instant: string,
  note: string | null,
  actorUserId: string,
  format: VisitFormat | null
): Promise<string> {
  const visitType = format?.visitType ?? 'home_check';

  const { rows } = await deps.pool.query<{ visit_id: string }>(
    `SELECT visit_id FROM home_visits
      WHERE application_id = $1 AND status IN ('scheduled', 'in_progress') AND visit_type = $2
      ORDER BY created_at DESC
      LIMIT 1`,
    [applicationId, visitType]
  );

  if (rows.length > 0) {
    // One statement, so the move and its timeline row land together: the visit row is locked
    // first (the order UpdateHomeVisit and the booking handlers use) and a reschedule row is
    // written only when the instant really changes.
    await deps.pool.query(
      `WITH prev AS (
         SELECT visit_id, scheduled_at FROM home_visits WHERE visit_id = $4 FOR UPDATE
       ), moved AS (
         UPDATE home_visits h
            SET scheduled_date = ${LONDON_DATE}, scheduled_time = ${LONDON_TIME},
                notes = COALESCE($2, h.notes),
                -- A visit moved to another instant is reminded again (visit-reminders job).
                reminder_sent_at = CASE
                  WHEN $1::timestamptz IS DISTINCT FROM h.scheduled_at THEN NULL
                  ELSE h.reminder_sent_at
                END,
                scheduled_at = $1::timestamptz,
                updated_by = $3, updated_at = now()
           FROM prev
          WHERE h.visit_id = prev.visit_id
        RETURNING h.visit_id, h.scheduled_at
       )
       INSERT INTO home_visit_reschedules
         (reschedule_id, visit_id, rescheduled_by, from_scheduled_at, to_scheduled_at)
       SELECT $5, moved.visit_id, $3, prev.scheduled_at, moved.scheduled_at
         FROM moved JOIN prev ON prev.visit_id = moved.visit_id
        WHERE prev.scheduled_at IS DISTINCT FROM moved.scheduled_at`,
      [instant, note, actorUserId, rows[0].visit_id, randomUUID()]
    );
    await writeVisitFormat(deps, rows[0].visit_id, format);
    return rows[0].visit_id;
  }

  const visitId = randomUUID();
  await deps.pool.query(
    `INSERT INTO home_visits
       (visit_id, application_id, scheduled_date, scheduled_time, scheduled_at, status, notes, created_by)
     VALUES ($2, $3, ${LONDON_DATE}, ${LONDON_TIME}, $1::timestamptz, 'scheduled', $4, $5)`,
    [instant, visitId, applicationId, note, actorUserId]
  );
  await deps.pool.query(
    `INSERT INTO home_visit_status_transitions
       (transition_id, visit_id, from_status, to_status, transitioned_by)
     VALUES ($1, $2, NULL, 'scheduled', $3)`,
    [randomUUID(), visitId, actorUserId]
  );
  await writeVisitFormat(deps, visitId, format);
  return visitId;
}

// Records the checker staff picked while scheduling (#1931), audited like an UpdateHomeVisit
// assignment. Re-sending the current checker writes and audits nothing.
async function assignChecker(
  deps: HandlerDeps,
  principal: Principal,
  application: { applicationId: string; rescueId: string },
  visitId: string,
  assignedStaff: string | undefined
): Promise<void> {
  if (assignedStaff === undefined) {
    return;
  }
  await withTransaction(deps, async ({ client, publish }) => {
    const { rows } = await client.query<{ assigned_staff: string | null }>(
      `SELECT assigned_staff FROM home_visits WHERE visit_id = $1 FOR UPDATE`,
      [visitId]
    );
    const previousAssignedStaff = rows[0]?.assigned_staff ?? null;
    if (previousAssignedStaff === assignedStaff) {
      return;
    }
    await client.query(
      `UPDATE home_visits SET assigned_staff = $1, updated_by = $2, updated_at = now()
        WHERE visit_id = $3`,
      [assignedStaff, principal.userId, visitId]
    );
    publish(
      homeVisitActionTaken(visitId, randomUUID(), {
        action: 'assign',
        actorUserId: principal.userId,
        details: {
          applicationId: application.applicationId,
          rescueId: application.rescueId,
          previousAssignedStaff,
          assignedStaff,
        },
      })
    );
  });
}

async function writeVisitFormat(
  deps: HandlerDeps,
  visitId: string,
  format: VisitFormat | null
): Promise<void> {
  if (format === null) {
    return;
  }
  await deps.pool.query(
    `UPDATE home_visits SET visit_type = $1, mode = $2, video_link = $3 WHERE visit_id = $4`,
    [format.visitType, format.mode, format.videoLink, visitId]
  );
}

const ISO_DATE_OR_INSTANT =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?<zone>Z|[+-]\d{2}:\d{2})?)?$/;

// scheduled_at arrives as an ISO instant ("2026-08-10T14:00:00.000Z" or
// "2026-08-10T15:00:00+01:00"), or as a bare date, which is read as midnight
// UTC. A time without an offset is read as UTC, not as the host's local time.
function toUtcInstant(scheduledAt: string): string {
  const match = ISO_DATE_OR_INSTANT.exec(scheduledAt);
  const isLocalTime = scheduledAt.includes('T') && match?.groups?.zone === undefined;
  const parsed = new Date(isLocalTime ? `${scheduledAt}Z` : scheduledAt);
  if (match === null || Number.isNaN(parsed.getTime())) {
    throw new HandlerError('INVALID_ARGUMENT', 'scheduled_at must be an ISO-8601 date or instant');
  }
  return parsed.toISOString();
}

// scheduled_date / scheduled_time carry the visit's UK wall-clock, as
// UpdateHomeVisit and the visit-booking handlers read and write them.
const LONDON_DATE = `(($1::timestamptz) AT TIME ZONE 'Europe/London')::date`;
const LONDON_TIME = `(($1::timestamptz) AT TIME ZONE 'Europe/London')::time`;

// --- CompleteHomeVisit -----------------------------------------------

export async function completeHomeVisit(
  deps: HandlerDeps,
  principal: Principal,
  req: CompleteHomeVisitRequest
): Promise<CompleteHomeVisitResponse> {
  ensure(principal, APPLICATIONS_PROCESS);
  const id = requireApplicationId(req.applicationId);
  if (req.outcome === undefined || req.outcome === 0) {
    throw new HandlerError('INVALID_ARGUMENT', 'outcome is required');
  }

  // Map the proto HomeVisitOutcome → the domain string. The enum-map
  // homeVisitOutcomeToDb gives the DB form, which is the same string
  // the domain uses.
  const outcome = homeVisitOutcomeToDb(req.outcome) as HomeVisitOutcome;

  const command: ApplicationCommand = {
    type: 'completeHomeVisit',
    outcome,
    actorUserId: principal.userId,
    notes: req.notes ?? null,
    at: new Date().toISOString(),
  };

  const state = await runCommand(
    deps,
    id,
    command,
    principal.userId,
    s => ({
      type: 'applications.homeVisitCompleted',
      id,
      payload: { applicationId: id, adopterId: s.adopterId, rescueId: s.rescueId, outcome },
    }),
    s => requireRescueScope(principal, APPLICATIONS_PROCESS, s)
  );

  return { application: stateToProto(state) };
}

// --- Approve ---------------------------------------------------------

export async function approve(
  deps: HandlerDeps,
  principal: Principal,
  req: ApproveRequest,
  slotFreed?: SlotFreedDeps
): Promise<ApproveResponse> {
  ensure(principal, APPLICATIONS_APPROVE);
  const id = requireApplicationId(req.applicationId);

  const command: ApplicationCommand = {
    type: 'approve',
    actorUserId: principal.userId,
    notes: req.notes ?? null,
    at: new Date().toISOString(),
  };

  const state = await runCommand(
    deps,
    id,
    command,
    principal.userId,
    s => ({
      type: 'applications.approved',
      id,
      payload: {
        applicationId: id,
        adopterId: s.adopterId,
        petId: s.petId,
        rescueId: s.rescueId,
        approvedBy: principal.userId,
      },
    }),
    s => requireRescueScope(principal, APPLICATIONS_APPROVE, s),
    s => ({
      action: 'approve',
      actorUserId: principal.userId,
      details: { adopterId: s.adopterId, petId: s.petId, rescueId: s.rescueId },
    }),
    approvalWrites(slotFreed)
  );

  return { application: stateToProto(state) };
}

// Runs in the approval's transaction. Stages `applications.agreementReady` (ids only) when the
// rescue requires a signed agreement, so service.notifications can ask the adopter to sign (#1957);
// it cannot read this schema. Then hands the freed slot to the waitlist like reject and withdraw.
function approvalWrites(slotFreed: SlotFreedDeps | undefined) {
  const inviteNext = inviteNextOnCommit(slotFreed);
  return async (
    client: PoolClient,
    s: { applicationId: string; adopterId: string; petId: string; rescueId: string },
    publish: (evt: PublishEnvelope) => void
  ): Promise<void> => {
    if (await isAgreementReady(client, s.rescueId)) {
      publish({
        type: 'applications.agreementReady',
        id: `applications.agreementReady.${s.applicationId}`,
        payload: {
          applicationId: s.applicationId,
          adopterId: s.adopterId,
          petId: s.petId,
          rescueId: s.rescueId,
        },
      });
    }
    await inviteNext?.(client, s, publish);
  };
}

// --- Reject ----------------------------------------------------------

export async function reject(
  deps: HandlerDeps,
  principal: Principal,
  req: RejectRequest,
  slotFreed?: SlotFreedDeps
): Promise<RejectResponse> {
  ensure(principal, APPLICATIONS_REJECT);
  const id = requireApplicationId(req.applicationId);
  if (req.reason === undefined || req.reason === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'reason is required');
  }

  const command: ApplicationCommand = {
    type: 'reject',
    actorUserId: principal.userId,
    reason: req.reason,
    at: new Date().toISOString(),
  };

  const state = await runCommand(
    deps,
    id,
    command,
    principal.userId,
    s => ({
      type: 'applications.rejected',
      id,
      payload: {
        applicationId: id,
        adopterId: s.adopterId,
        petId: s.petId,
        rescueId: s.rescueId,
        rejectedBy: principal.userId,
        reason: req.reason,
      },
    }),
    s => requireRescueScope(principal, APPLICATIONS_REJECT, s),
    s => ({
      action: 'reject',
      actorUserId: principal.userId,
      details: {
        adopterId: s.adopterId,
        petId: s.petId,
        rescueId: s.rescueId,
        reason: req.reason,
      },
    }),
    inviteNextOnCommit(slotFreed)
  );

  return { application: stateToProto(state) };
}

// --- Withdraw --------------------------------------------------------

export async function withdraw(
  deps: HandlerDeps,
  principal: Principal,
  req: WithdrawRequest,
  slotFreed?: SlotFreedDeps
): Promise<WithdrawResponse> {
  // Adopter-or-staff. An adopter withdraws their own application; staff
  // can withdraw on their behalf. The base APPLICATIONS_UPDATE gate is the
  // cheap upfront check; the runCommand authorize hook then enforces that
  // the principal is the owning adopter OR scoped to the owning rescue
  // (the loaded aggregate carries both).
  ensure(principal, APPLICATIONS_UPDATE);
  const id = requireApplicationId(req.applicationId);

  const command: ApplicationCommand = {
    type: 'withdraw',
    actorUserId: principal.userId,
    reason: req.reason ?? null,
    at: new Date().toISOString(),
  };

  const state = await runCommand(
    deps,
    id,
    command,
    principal.userId,
    s => ({
      type: 'applications.withdrawn',
      id,
      payload: {
        applicationId: id,
        adopterId: s.adopterId,
        rescueId: s.rescueId,
        withdrawnBy: principal.userId,
      },
    }),
    s => requireOwnerOrRescueScope(principal, APPLICATIONS_UPDATE, s),
    s => ({
      action: 'withdraw',
      actorUserId: principal.userId,
      details: {
        adopterId: s.adopterId,
        petId: s.petId,
        rescueId: s.rescueId,
        reason: req.reason ?? null,
      },
    }),
    inviteNextOnCommit(slotFreed)
  );

  const application = stateToProto(state);
  return {
    application: seesStaffDetail(principal, state.rescueId)
      ? application
      : toAdopterApplication(application),
  };
}

// --- MarkAdopted -----------------------------------------------------

export async function markAdopted(
  deps: HandlerDeps,
  principal: Principal,
  req: MarkAdoptedRequest
): Promise<MarkAdoptedResponse> {
  ensure(principal, APPLICATIONS_APPROVE);
  const id = requireApplicationId(req.applicationId);

  const command: ApplicationCommand = {
    type: 'markAdopted',
    at: new Date().toISOString(),
  };

  const state = await runCommand(
    deps,
    id,
    command,
    principal.userId,
    s => ({
      type: 'applications.adopted',
      id,
      payload: { applicationId: id, adopterId: s.adopterId, petId: s.petId, rescueId: s.rescueId },
    }),
    s => requireRescueScope(principal, APPLICATIONS_APPROVE, s),
    undefined,
    // The check-in clock starts at adoption; the rows commit with it.
    async (client, s) => {
      await createCheckInsForAdoption(client, {
        applicationId: id,
        adopterId: s.adopterId,
        rescueId: s.rescueId,
        petId: s.petId,
        adoptedAt: s.adoptedAt ?? command.at,
      });
    }
  );

  return { application: stateToProto(state) };
}
