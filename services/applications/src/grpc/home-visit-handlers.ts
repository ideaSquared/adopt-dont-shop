// gRPC handlers — home-visit scheduling detail (ADS-1152).
//
// The home_visits / home_visit_status_transitions tables (migrations
// 004-006) hold the granular per-visit lifecycle (scheduled →
// in_progress → completed | cancelled) — non-aggregate operational
// detail alongside the event-sourced Application's single-visit
// summary (home_visit_scheduled_at / outcome / notes on
// ApplicationState). A home_visits row is created by ScheduleHomeVisit
// (review-handlers.ts) the first time an application's visit is
// scheduled; UpdateHomeVisit drives the granular status machine from
// there by INSERTing into home_visit_status_transitions — the AFTER
// INSERT trigger (migration 006) propagates the new status onto
// home_visits.status, so the status-machine invariant is enforced by
// the database, not re-implemented here.
//
// ListHomeVisits is a plain read off deps.pool. UpdateHomeVisit writes
// inside withTransaction (#1929): the UPDATE, the transition row and the
// audit events commit together, and the events only fire on commit.
//
// Two kinds of caller may update a visit:
//   - staff holding applications.review for the rescue: any field, and
//     they are the only ones who can assign a checker;
//   - the assigned checker, holding home_visits.conduct for the rescue:
//     only status (in_progress / completed), outcome and notes, and only
//     on a visit assigned to them. ListMyHomeVisits is their trimmed view.

import { randomUUID } from 'node:crypto';

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import {
  APPLICATIONS_PROCESS,
  APPLICATIONS_VIEW,
  HOME_VISITS_CONDUCT,
  type RescueId,
} from '@adopt-dont-shop/lib.types';
import type {
  HomeVisitRecord,
  ListHomeVisitsRequest,
  ListHomeVisitsResponse,
  ListMyHomeVisitsRequest,
  ListMyHomeVisitsResponse,
  MyHomeVisitRecord,
  UpdateHomeVisitRequest,
  UpdateHomeVisitResponse,
} from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './adapter.js';
import { seesStaffDetail, toAdopterVisit } from './adopter-view.js';
import { homeVisitActionTaken } from './audit.js';
import { requireDraftAwareReadScope } from './command-runner.js';
import { resolveUpdateFormat } from './home-visit-format.js';
import { principalToMetadata } from './principal.js';
import type { RescueClient } from './rescue-client.js';

const VALID_STATUSES = new Set(['scheduled', 'in_progress', 'completed', 'cancelled']);
const VALID_OUTCOMES = new Set(['approved', 'rejected', 'conditional']);

// Legal target statuses per current status — scheduled → in_progress →
// completed | cancelled, plus a same-status "update" (reschedule) which
// the caller signals by omitting `status` entirely (checked separately).
const ALLOWED_NEXT: Record<string, ReadonlyArray<string>> = {
  scheduled: ['scheduled', 'in_progress', 'cancelled'],
  in_progress: ['in_progress', 'completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

export type VisitRow = {
  visit_id: string;
  application_id: string;
  scheduled_date: string;
  scheduled_time: string;
  assigned_staff: string | null;
  status: string;
  notes: string | null;
  outcome: string | null;
  outcome_notes: string | null;
  reschedule_reason: string | null;
  cancelled_reason: string | null;
  completed_at: Date | null;
  visit_type: string;
  mode: string;
  video_link: string | null;
  scheduled_at: Date | null;
  slot_id: string | null;
  reschedule_count: number;
  created_at: Date;
  updated_at: Date;
};

type OwnerRow = {
  user_id: string;
  rescue_id: string;
  status: string;
};

export function toHomeVisitRecord(row: VisitRow): HomeVisitRecord {
  const record: HomeVisitRecord = {
    visitId: row.visit_id,
    applicationId: row.application_id,
    scheduledDate: row.scheduled_date,
    scheduledTime: row.scheduled_time,
    status: row.status,
    visitType: row.visit_type,
    mode: row.mode,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
  if (row.assigned_staff !== null) {
    record.assignedStaff = row.assigned_staff;
  }
  if (row.notes !== null) {
    record.notes = row.notes;
  }
  if (row.outcome !== null) {
    record.outcome = row.outcome;
  }
  if (row.outcome_notes !== null) {
    record.outcomeNotes = row.outcome_notes;
  }
  if (row.reschedule_reason !== null) {
    record.rescheduleReason = row.reschedule_reason;
  }
  if (row.cancelled_reason !== null) {
    record.cancelledReason = row.cancelled_reason;
  }
  if (row.completed_at !== null) {
    record.completedAt = row.completed_at.toISOString();
  }
  if (typeof row.video_link === 'string') {
    record.videoLink = row.video_link;
  }
  if (row.scheduled_at instanceof Date) {
    record.scheduledAt = row.scheduled_at.toISOString();
  }
  if (typeof row.slot_id === 'string') {
    record.slotId = row.slot_id;
  }
  if (typeof row.reschedule_count === 'number') {
    record.rescheduleCount = row.reschedule_count;
  }
  return record;
}

function requireApplicationId(applicationId: string | undefined): string {
  if (applicationId === undefined || applicationId === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'application_id is required');
  }
  return applicationId;
}

async function loadOwnerOrThrow(deps: HandlerDeps, applicationId: string): Promise<OwnerRow> {
  const { rows } = await deps.pool.query<OwnerRow>(
    `SELECT user_id, rescue_id, status FROM applications WHERE application_id = $1 AND deleted_at IS NULL`,
    [applicationId]
  );
  if (rows.length === 0) {
    throw new HandlerError('NOT_FOUND', 'application not found');
  }
  return rows[0];
}

// --- ListHomeVisits ----------------------------------------------------

// ADS-1323: ListHomeVisitsRequest has no pagination fields, so this is a
// hard cap rather than a page size.
const LIST_HOME_VISITS_LIMIT = 500;

export async function listHomeVisits(
  deps: HandlerDeps,
  principal: Principal,
  req: ListHomeVisitsRequest
): Promise<ListHomeVisitsResponse> {
  const applicationId = requireApplicationId(req.applicationId);
  const owner = await loadOwnerOrThrow(deps, applicationId);

  // ADS-1261: a draft application's home visits are private to the owning
  // adopter; rescue staff may read them only once it has left draft.
  requireDraftAwareReadScope(principal, APPLICATIONS_VIEW, {
    status: owner.status,
    adopterId: owner.user_id,
    rescueId: owner.rescue_id,
  });

  const { rows } = await deps.pool.query<VisitRow>(
    `SELECT visit_id, application_id, scheduled_date, scheduled_time, assigned_staff, status,
            notes, outcome, outcome_notes, reschedule_reason, cancelled_reason, completed_at,
            visit_type, mode, video_link, scheduled_at, slot_id, reschedule_count,
            created_at, updated_at
       FROM home_visits
      WHERE application_id = $1
      ORDER BY created_at DESC
      LIMIT ${LIST_HOME_VISITS_LIMIT}`,
    [applicationId]
  );

  const visits = rows.map(toHomeVisitRecord);
  return {
    visits: seesStaffDetail(principal, owner.rescue_id) ? visits : visits.map(toAdopterVisit),
  };
}

// --- ListMyHomeVisits ----------------------------------------------------

// Like ListHomeVisits, the request has no pagination fields, so this is a hard cap.
const LIST_MY_HOME_VISITS_LIMIT = 200;

type MyVisitRow = {
  visit_id: string;
  application_id: string;
  rescue_id: string;
  scheduled_date: string;
  scheduled_time: string;
  scheduled_at: Date | null;
  status: string;
  visit_type: string;
  mode: string;
  video_link: string | null;
  notes: string | null;
  outcome: string | null;
  outcome_notes: string | null;
  completed_at: Date | null;
  application_status: string;
  applicant_name: string | null;
  applicant_phone: string | null;
  address_line: string | null;
  city: string | null;
  postcode: string | null;
  pet_type: string | null;
  pet_breed: string | null;
};

const joinAddress = (row: MyVisitRow): string | undefined => {
  const parts = [row.address_line, row.city, row.postcode]
    .map(part => part?.trim() ?? '')
    .filter(part => part !== '');
  return parts.length > 0 ? parts.join(', ') : undefined;
};

function toMyHomeVisitRecord(row: MyVisitRow): MyHomeVisitRecord {
  const record: MyHomeVisitRecord = {
    visitId: row.visit_id,
    applicationId: row.application_id,
    rescueId: row.rescue_id,
    scheduledDate: row.scheduled_date,
    scheduledTime: row.scheduled_time,
    status: row.status,
    visitType: row.visit_type,
    mode: row.mode,
  };
  if (row.scheduled_at !== null) {
    record.scheduledAt = row.scheduled_at.toISOString();
  }
  if (row.video_link !== null) {
    record.videoLink = row.video_link;
  }
  if (row.notes !== null) {
    record.notes = row.notes;
  }
  if (row.outcome !== null) {
    record.outcome = row.outcome;
  }
  if (row.outcome_notes !== null) {
    record.outcomeNotes = row.outcome_notes;
  }
  if (row.completed_at !== null) {
    record.completedAt = row.completed_at.toISOString();
  }
  if (row.applicant_name !== null) {
    record.applicantName = row.applicant_name;
  }
  // Contact details are only needed to carry the visit out. Once it is completed or cancelled, or
  // the application was rejected, the volunteer keeps the record but not the adopter's phone or
  // address.
  const needsContact =
    ['scheduled', 'in_progress'].includes(row.status) && row.application_status !== 'rejected';
  if (needsContact && row.applicant_phone !== null) {
    record.applicantPhone = row.applicant_phone;
  }
  // The address is only needed to turn up, so a video visit never carries it.
  const address = needsContact && row.mode === 'in_person' ? joinAddress(row) : undefined;
  if (address !== undefined) {
    record.address = address;
  }
  if (row.pet_type !== null) {
    record.petType = row.pet_type;
  }
  if (row.pet_breed !== null) {
    record.petBreed = row.pet_breed;
  }
  return record;
}

// The visits assigned to the caller, soonest first. A checker sees no other visit and no other
// part of the application than the few fields a visit needs; the address stays hidden for video
// visits. Draft and withdrawn applications drop out; erased ones are anonymised, so they carry no
// personal data. The adopter's phone and address are only sent while the visit is still to be
// carried out (scheduled or in progress) and the application has not been rejected.
export async function listMyHomeVisits(
  deps: HandlerDeps,
  principal: Principal,
  _req: ListMyHomeVisitsRequest
): Promise<ListMyHomeVisitsResponse> {
  const rescueId = principal.rescueId;
  if (rescueId === undefined || !requirePermission(principal, HOME_VISITS_CONDUCT, { rescueId })) {
    throw new HandlerError('PERMISSION_DENIED', `'${HOME_VISITS_CONDUCT}' required`);
  }

  const { rows } = await deps.pool.query<MyVisitRow>(
    `SELECT v.visit_id, v.application_id, a.rescue_id, v.scheduled_date, v.scheduled_time,
            v.scheduled_at, v.status, v.visit_type, v.mode, v.video_link, v.notes, v.outcome,
            v.outcome_notes, v.completed_at, a.status AS application_status, a.applicant_name,
            a.documents #>> '{answers,personalInfo,phone}' AS applicant_phone,
            a.documents #>> '{answers,personalInfo,address}' AS address_line,
            a.documents #>> '{answers,personalInfo,city}' AS city,
            COALESCE(a.documents #>> '{answers,personalInfo,postcode}',
                     a.documents #>> '{answers,personalInfo,zipCode}') AS postcode,
            a.pet_type, a.pet_breed
       FROM home_visits v
       JOIN applications a ON a.application_id = v.application_id
      WHERE v.assigned_staff = $1
        AND a.rescue_id = $2
        AND a.deleted_at IS NULL
        AND a.status NOT IN ('draft', 'withdrawn')
      ORDER BY v.scheduled_at ASC NULLS LAST, v.created_at DESC
      LIMIT ${LIST_MY_HOME_VISITS_LIMIT}`,
    [principal.userId, rescueId]
  );

  return { visits: rows.map(toMyHomeVisitRecord) };
}

// --- UpdateHomeVisit -----------------------------------------------------

// What the assigned checker may set. Everything else on the request is staff-only.
const CHECKER_STATUSES = new Set(['in_progress', 'completed']);
const TERMINAL_STATUSES = new Set(['completed', 'cancelled']);

// True when a checker's request touches anything beyond status, outcome and notes.
const touchesStaffOnlyFields = (req: UpdateHomeVisitRequest): boolean =>
  [
    req.scheduledDate,
    req.scheduledTime,
    req.assignedStaff,
    req.rescheduleReason,
    req.cancelledReason,
    req.mode,
    req.videoLink,
  ].some(value => value !== undefined);

// The checker must be staff of the application's rescue. Membership lives in service.rescue, so
// it is asked there under the caller's principal (no cross-schema reads).
export async function requireRescueStaffMember(
  rescueClient: RescueClient,
  principal: Principal,
  rescueId: string,
  userId: string
): Promise<void> {
  const members = await rescueClient
    .listStaffMembers({ rescueId }, principalToMetadata(principal))
    .catch((err: unknown) => {
      // A gRPC failure is an Error carrying a numeric `code`, but the client rejects with unknown.
      const code = (err as { code?: number }).code;
      if (code === GRPC_PERMISSION_DENIED) {
        throw new HandlerError('PERMISSION_DENIED', 'not allowed to list the rescue staff');
      }
      if (code === GRPC_UNAVAILABLE || code === GRPC_DEADLINE_EXCEEDED) {
        throw new HandlerError('UNAVAILABLE', 'rescue staff could not be checked, try again');
      }
      throw new HandlerError('INTERNAL', 'failed to check the rescue staff');
    });
  if (!members.staffMembers.some(member => member.userId === userId)) {
    throw new HandlerError('INVALID_ARGUMENT', 'assigned_staff is not staff of this rescue');
  }
}

// grpc-js status codes, named here so the handler does not import grpc-js.
const GRPC_PERMISSION_DENIED = 7;
const GRPC_DEADLINE_EXCEEDED = 4;
const GRPC_UNAVAILABLE = 14;

export const VISIT_COLUMNS = `visit_id, application_id, scheduled_date, scheduled_time, assigned_staff, status,
            notes, outcome, outcome_notes, reschedule_reason, cancelled_reason, completed_at,
            visit_type, mode, video_link, scheduled_at, slot_id, reschedule_count,
            created_at, updated_at`;

export async function updateHomeVisit(
  deps: HandlerDeps,
  principal: Principal,
  req: UpdateHomeVisitRequest,
  rescueClient: RescueClient
): Promise<UpdateHomeVisitResponse> {
  const applicationId = requireApplicationId(req.applicationId);
  if (req.visitId === undefined || req.visitId === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'visit_id is required');
  }
  const visitId = req.visitId;

  const owner = await loadOwnerOrThrow(deps, applicationId);
  const scope = { rescueId: owner.rescue_id as RescueId };
  const isStaff = requirePermission(principal, APPLICATIONS_PROCESS, scope);
  const isChecker = !isStaff && requirePermission(principal, HOME_VISITS_CONDUCT, scope);
  if (!isStaff && !isChecker) {
    throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_PROCESS}' required`);
  }
  // ADS-1272 (defence-in-depth): refuse to mutate a home visit while the
  // application is still a private draft. A visit normally only exists
  // post-submission, but guard the write path for parity with the read scope.
  if (owner.status === 'draft') {
    throw new HandlerError('PERMISSION_DENIED', 'application is a draft');
  }
  if (isChecker && (touchesStaffOnlyFields(req) || req.status === 'cancelled')) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      'a checker may only record status, outcome and notes on their own visit'
    );
  }
  if (req.assignedStaff !== undefined) {
    if (req.assignedStaff === '') {
      throw new HandlerError('INVALID_ARGUMENT', 'assigned_staff must not be empty');
    }
    await requireRescueStaffMember(rescueClient, principal, owner.rescue_id, req.assignedStaff);
  }

  const key = randomUUID();
  const visit = await withTransaction(deps, async ({ client, publish }) => {
    const { rows } = await client.query<VisitRow>(
      `SELECT ${VISIT_COLUMNS}
         FROM home_visits
        WHERE visit_id = $1 AND application_id = $2
        FOR UPDATE`,
      [visitId, applicationId]
    );
    const current = rows[0];
    if (current === undefined) {
      throw new HandlerError('NOT_FOUND', 'home visit not found');
    }
    // A checker holds only the visits assigned to them; anyone else's is off limits.
    if (isChecker && current.assigned_staff !== principal.userId) {
      throw new HandlerError('PERMISSION_DENIED', 'this visit is not assigned to you');
    }

    if (isChecker) {
      // A checker records an outcome only by completing a visit that is still open. A finished
      // visit is staff's to correct, and an outcome needs the completing status with it.
      if (TERMINAL_STATUSES.has(current.status)) {
        throw new HandlerError('FAILED_PRECONDITION', `visit is already ${current.status}`);
      }
      const recordsOutcome =
        req.outcome !== undefined ||
        req.outcomeNotes !== undefined ||
        req.completedAt !== undefined;
      if (recordsOutcome && req.status !== 'completed') {
        throw new HandlerError(
          'FAILED_PRECONDITION',
          'an outcome can only be recorded when completing the visit'
        );
      }
    }

    if (req.status !== undefined) {
      if (!VALID_STATUSES.has(req.status)) {
        throw new HandlerError('INVALID_ARGUMENT', `invalid status '${req.status}'`);
      }
      if (isChecker && !CHECKER_STATUSES.has(req.status) && req.status !== current.status) {
        throw new HandlerError('PERMISSION_DENIED', 'a checker may only start or complete a visit');
      }
      const allowed = ALLOWED_NEXT[current.status] ?? [];
      if (req.status !== current.status && !allowed.includes(req.status)) {
        throw new HandlerError(
          'INVALID_ARGUMENT',
          `cannot transition home visit from '${current.status}' to '${req.status}'`
        );
      }
    }
    if (req.outcome !== undefined && !VALID_OUTCOMES.has(req.outcome)) {
      throw new HandlerError('INVALID_ARGUMENT', `invalid outcome '${req.outcome}'`);
    }

    // Only touch mode / video_link when the caller supplied one of them; a
    // plain reschedule or status change leaves the visit's format as it is.
    const formatChange =
      req.mode !== undefined || req.videoLink !== undefined
        ? resolveUpdateFormat(req, { mode: current.mode, videoLink: current.video_link })
        : null;

    await client.query(
      `UPDATE home_visits SET
         scheduled_date = COALESCE($1, scheduled_date),
         scheduled_time = COALESCE($2, scheduled_time),
         assigned_staff = COALESCE($3, assigned_staff),
         notes = COALESCE($4, notes),
         outcome = COALESCE($5, outcome),
         outcome_notes = COALESCE($6, outcome_notes),
         reschedule_reason = COALESCE($7, reschedule_reason),
         cancelled_reason = COALESCE($8, cancelled_reason),
         completed_at = COALESCE($9, completed_at),
         updated_by = $10,
         mode = COALESCE($12, mode),
         video_link = CASE WHEN $13::boolean THEN $14 ELSE video_link END,
         scheduled_at = CASE
           WHEN $1::date IS NULL AND $2::time IS NULL THEN scheduled_at
           ELSE (COALESCE($1::date, scheduled_date) + COALESCE($2::time, scheduled_time))
                  AT TIME ZONE 'Europe/London'
         END,
         -- A visit moved to another instant is reminded again (visit-reminders job); re-sending
         -- the same date and time leaves the stamp alone.
         reminder_sent_at = CASE
           WHEN ($1::date IS NOT NULL OR $2::time IS NOT NULL)
            AND (COALESCE($1::date, scheduled_date) + COALESCE($2::time, scheduled_time))
                  AT TIME ZONE 'Europe/London' IS DISTINCT FROM scheduled_at
           THEN NULL
           ELSE reminder_sent_at
         END,
         updated_at = now()
       WHERE visit_id = $11`,
      [
        req.scheduledDate ?? null,
        req.scheduledTime ?? null,
        req.assignedStaff ?? null,
        req.notes ?? null,
        req.outcome ?? null,
        req.outcomeNotes ?? null,
        req.rescheduleReason ?? null,
        req.cancelledReason ?? null,
        req.completedAt ?? null,
        principal.userId,
        visitId,
        formatChange?.mode ?? null,
        formatChange !== null,
        formatChange?.videoLink ?? null,
      ]
    );

    // A new date or time is one more entry on the application timeline. Only a real move counts:
    // resending the current time records nothing. The reason stays on home_visits.
    if (req.scheduledDate !== undefined || req.scheduledTime !== undefined) {
      await client.query(
        `INSERT INTO home_visit_reschedules
           (reschedule_id, visit_id, rescheduled_by, from_scheduled_at, to_scheduled_at)
         SELECT $1, visit_id, $2, $3::timestamptz, scheduled_at
           FROM home_visits
          WHERE visit_id = $4 AND scheduled_at IS DISTINCT FROM $3::timestamptz`,
        [randomUUID(), principal.userId, current.scheduled_at, visitId]
      );
    }

    // Each change of outcome is its own timeline entry, credited to whoever wrote it and when.
    // Resending the current outcome records nothing.
    if (req.outcome !== undefined && req.outcome !== current.outcome) {
      await client.query(
        `INSERT INTO home_visit_outcomes (outcome_event_id, visit_id, recorded_by, outcome)
         VALUES ($1, $2, $3, $4)`,
        [randomUUID(), visitId, principal.userId, req.outcome]
      );
    }

    // A status transition is logged via the append-only transitions table
    // — the AFTER INSERT trigger (migration 006) propagates it onto
    // home_visits.status. Omitting `status` (a plain reschedule) or
    // resending the current status skips this so no spurious transition
    // row is written.
    if (req.status !== undefined && req.status !== current.status) {
      await client.query(
        `INSERT INTO home_visit_status_transitions
           (transition_id, visit_id, from_status, to_status, transitioned_by, reason)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          randomUUID(),
          visitId,
          current.status,
          req.status,
          principal.userId,
          req.rescheduleReason ?? req.cancelledReason ?? null,
        ]
      );
    }

    // Audit trail (forensic): who was assigned, and who recorded which outcome. Ids and the
    // outcome value only; notes are personal data.
    if (req.assignedStaff !== undefined && req.assignedStaff !== current.assigned_staff) {
      publish(
        homeVisitActionTaken(visitId, key, {
          action: 'assign',
          actorUserId: principal.userId,
          details: {
            applicationId,
            rescueId: owner.rescue_id,
            previousAssignedStaff: current.assigned_staff,
            assignedStaff: req.assignedStaff,
          },
        })
      );
    }
    if (req.outcome !== undefined) {
      publish(
        homeVisitActionTaken(visitId, key, {
          action: 'record_outcome',
          actorUserId: principal.userId,
          details: {
            applicationId,
            rescueId: owner.rescue_id,
            outcome: req.outcome,
            status: req.status ?? current.status,
            recordedByAssignedChecker: isChecker,
          },
        })
      );
    }

    const { rows: after } = await client.query<VisitRow>(
      `SELECT ${VISIT_COLUMNS}
         FROM home_visits
        WHERE visit_id = $1`,
      [visitId]
    );
    return after[0];
  });

  return { visit: toHomeVisitRecord(visit) };
}
