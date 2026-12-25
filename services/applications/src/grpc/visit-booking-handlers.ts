// gRPC handlers — rescue visit slots and adopter self-booking (#1930, step 3 of #1753).
//
// A rescue publishes slots (visit_slots, migration 025). The adopter who owns an application books
// one: booking creates the home_visits row and claims the slot in a single transaction. A slot
// has capacity one, enforced by a partial UNIQUE index on home_visits(slot_id) over open visits,
// so concurrent bookings of one slot cannot both commit. The handlers also lock the application
// and the slot rows so the loser gets a clean FAILED_PRECONDITION instead of a constraint error,
// and the unique violation is mapped to the same code as a backstop.
//
// Decisions (approved on #1930):
//   - a booked slot is confirmed immediately; the checker is the slot's pre-set one, or staff
//     assign one later through UpdateHomeVisit;
//   - an adopter can reschedule or cancel until 24 hours before the visit, and reschedule at most
//     twice; after that they contact the rescue;
//   - a booking never changes the application status (the event-sourced aggregate is untouched).
//
// Staff (slot management) need applications.review scoped to the rescue. The adopter handlers
// need applications.read / applications.update AND must be the application's own adopter: the
// SQL and the ownership check are strictly self-scoped, so not even rescue staff or super_admin
// can book for someone else.
//
// Free-text reasons are personal data: they are stored on the visit, never logged, and never put
// on an event or audit payload.

import { randomUUID } from 'node:crypto';

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import {
  APPLICATIONS_PROCESS,
  APPLICATIONS_UPDATE,
  APPLICATIONS_VIEW,
  type RescueId,
} from '@adopt-dont-shop/lib.types';
import type {
  BookVisitSlotRequest,
  BookVisitSlotResponse,
  CancelVisitBookingRequest,
  CancelVisitBookingResponse,
  CreateVisitSlotRequest,
  CreateVisitSlotResponse,
  DeleteVisitSlotRequest,
  DeleteVisitSlotResponse,
  ListAvailableVisitSlotsRequest,
  ListAvailableVisitSlotsResponse,
  ListVisitSlotsRequest,
  ListVisitSlotsResponse,
  RescheduleVisitBookingRequest,
  RescheduleVisitBookingResponse,
  VisitSlot,
} from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './adapter.js';
import { toAdopterVisit } from './adopter-view.js';
import { homeVisitActionTaken, visitSlotActionTaken } from './audit.js';
import {
  parseVideoLink,
  parseVisitMode,
  parseVisitType,
  type VisitMode,
  type VisitType,
} from './home-visit-format.js';
import {
  requireRescueStaffMember,
  toHomeVisitRecord,
  VISIT_COLUMNS,
  type VisitRow,
} from './home-visit-handlers.js';
import type { RescueClient } from './rescue-client.js';

export const MIN_SLOT_MINUTES = 15;
export const MAX_SLOT_MINUTES = 240;
export const MAX_ADOPTER_CHANGES = 2;
export const MAX_REASON_LENGTH = 1000;

const LIST_SLOTS_LIMIT = 500;
const LIST_AVAILABLE_SLOTS_LIMIT = 200;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PG_UNIQUE_VIOLATION = '23505';
const OPEN_SLOT_INDEX = 'home_visits_open_slot_id_unique_idx';

// An application the adopter can no longer arrange visits for.
const CLOSED_STATUSES = new Set(['rejected', 'withdrawn', 'adopted']);

type SlotRow = {
  slot_id: string;
  rescue_id: string;
  starts_at: Date;
  duration_minutes: number;
  visit_type: string;
  mode: string;
  video_link: string | null;
  checker_user_id: string | null;
  booked: boolean;
};

// A slot is held by an open visit of an application that is still live. A withdrawn or rejected
// application can no longer cancel its booking, so its visit stops holding the slot (the stale
// slot_id is cleared the next time the slot is claimed).
const SLOT_HELD = `EXISTS (
         SELECT 1 FROM home_visits v
           JOIN applications ha ON ha.application_id = v.application_id
          WHERE v.slot_id = s.slot_id AND v.status <> 'cancelled'
            AND ha.status NOT IN ('rejected', 'withdrawn'))`;

const SLOT_COLUMNS = `s.slot_id, s.rescue_id, s.starts_at, s.duration_minutes, s.visit_type, s.mode,
       s.video_link, s.checker_user_id, ${SLOT_HELD} AS booked`;

type ApplicationRow = {
  user_id: string;
  rescue_id: string;
  status: string;
};

const toSlot = (row: SlotRow): VisitSlot => ({
  slotId: row.slot_id,
  rescueId: row.rescue_id,
  startsAt: row.starts_at.toISOString(),
  durationMinutes: row.duration_minutes,
  visitType: row.visit_type,
  mode: row.mode,
  booked: row.booked,
  ...(row.video_link !== null ? { videoLink: row.video_link } : {}),
  ...(row.checker_user_id !== null ? { checkerUserId: row.checker_user_id } : {}),
});

// What an adopter may see of a slot before booking it: no video link (that is for whoever books
// it) and no checker.
const toAdopterSlot = (row: SlotRow): VisitSlot => ({
  slotId: row.slot_id,
  rescueId: row.rescue_id,
  startsAt: row.starts_at.toISOString(),
  durationMinutes: row.duration_minutes,
  visitType: row.visit_type,
  mode: row.mode,
  booked: false,
});

function requireUuid(value: string | undefined, field: string): string {
  if (value === undefined || !UUID_PATTERN.test(value)) {
    throw new HandlerError('INVALID_ARGUMENT', `${field} must be a UUID`);
  }
  return value;
}

function requireStaff(principal: Principal, rescueId: string): void {
  if (!requirePermission(principal, APPLICATIONS_PROCESS, { rescueId: rescueId as RescueId })) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${APPLICATIONS_PROCESS}' required for this rescue`
    );
  }
}

function requireReason(reason: string | undefined): string {
  const trimmed = reason?.trim() ?? '';
  if (trimmed === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'reason is required');
  }
  if ([...trimmed].length > MAX_REASON_LENGTH) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `reason must be at most ${MAX_REASON_LENGTH} characters`
    );
  }
  return trimmed;
}

const isPgError = (err: unknown): err is { code?: unknown; constraint?: unknown } =>
  typeof err === 'object' && err !== null;

const isOpenSlotConflict = (err: unknown): boolean =>
  isPgError(err) && err.code === PG_UNIQUE_VIOLATION && err.constraint === OPEN_SLOT_INDEX;

// Another booking won the slot between our check and our write.
const slotTaken = (): HandlerError =>
  new HandlerError('FAILED_PRECONDITION', 'that slot has just been booked, pick another');

async function mapSlotConflict<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw isOpenSlotConflict(err) ? slotTaken() : err;
  }
}

// --- Slot management (staff) -------------------------------------------

export async function createVisitSlot(
  deps: HandlerDeps,
  principal: Principal,
  req: CreateVisitSlotRequest,
  rescueClient: RescueClient
): Promise<CreateVisitSlotResponse> {
  const rescueId = requireUuid(req.rescueId, 'rescue_id');
  requireStaff(principal, rescueId);

  const startsAt = new Date(req.startsAt);
  if (Number.isNaN(startsAt.getTime())) {
    throw new HandlerError('INVALID_ARGUMENT', 'starts_at must be an ISO-8601 instant');
  }
  if (startsAt.getTime() <= Date.now()) {
    throw new HandlerError('INVALID_ARGUMENT', 'starts_at must be in the future');
  }
  if (
    !Number.isInteger(req.durationMinutes) ||
    req.durationMinutes < MIN_SLOT_MINUTES ||
    req.durationMinutes > MAX_SLOT_MINUTES
  ) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `duration_minutes must be between ${MIN_SLOT_MINUTES} and ${MAX_SLOT_MINUTES}`
    );
  }
  const visitType: VisitType = parseVisitType(req.visitType);
  const mode: VisitMode = parseVisitMode(req.mode);
  const rawLink = req.videoLink === undefined || req.videoLink === '' ? null : req.videoLink;
  if (rawLink !== null && mode !== 'video') {
    throw new HandlerError('INVALID_ARGUMENT', 'video_link is only allowed for video slots');
  }
  const videoLink = rawLink === null ? null : parseVideoLink(rawLink);
  const checkerUserId =
    req.checkerUserId === undefined || req.checkerUserId === '' ? null : req.checkerUserId;
  if (checkerUserId !== null) {
    requireUuid(checkerUserId, 'checker_user_id');
    await requireRescueStaffMember(rescueClient, principal, rescueId, checkerUserId);
  }

  const slotId = randomUUID();
  const row = await withTransaction(deps, async ({ client, publish }) => {
    const { rows } = await client.query<SlotRow>(
      `INSERT INTO visit_slots
         (slot_id, rescue_id, starts_at, duration_minutes, visit_type, mode, video_link,
          checker_user_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING slot_id, rescue_id, starts_at, duration_minutes, visit_type, mode, video_link,
                 checker_user_id, false AS booked`,
      [
        slotId,
        rescueId,
        startsAt.toISOString(),
        req.durationMinutes,
        visitType,
        mode,
        videoLink,
        checkerUserId,
        principal.userId,
      ]
    );
    publish(
      visitSlotActionTaken(slotId, {
        action: 'create',
        actorUserId: principal.userId,
        details: {
          rescueId,
          startsAt: startsAt.toISOString(),
          durationMinutes: req.durationMinutes,
          visitType,
          mode,
          hasCheckerPreset: checkerUserId !== null,
        },
      })
    );
    return rows[0];
  });

  return { slot: toSlot(row) };
}

export async function listVisitSlots(
  deps: HandlerDeps,
  principal: Principal,
  req: ListVisitSlotsRequest
): Promise<ListVisitSlotsResponse> {
  const rescueId = requireUuid(req.rescueId, 'rescue_id');
  requireStaff(principal, rescueId);

  const from = req.from === undefined || req.from === '' ? new Date() : new Date(req.from);
  if (Number.isNaN(from.getTime())) {
    throw new HandlerError('INVALID_ARGUMENT', 'from must be an ISO-8601 instant');
  }

  const { rows } = await deps.pool.query<SlotRow>(
    `SELECT ${SLOT_COLUMNS}
       FROM visit_slots s
      WHERE s.rescue_id = $1 AND s.starts_at >= $2
      ORDER BY s.starts_at, s.slot_id
      LIMIT ${LIST_SLOTS_LIMIT}`,
    [rescueId, from.toISOString()]
  );
  return { slots: rows.map(toSlot) };
}

export async function deleteVisitSlot(
  deps: HandlerDeps,
  principal: Principal,
  req: DeleteVisitSlotRequest
): Promise<DeleteVisitSlotResponse> {
  const rescueId = requireUuid(req.rescueId, 'rescue_id');
  const slotId = requireUuid(req.slotId, 'slot_id');
  requireStaff(principal, rescueId);

  await withTransaction(deps, async ({ client, publish }) => {
    const booked = new HandlerError('FAILED_PRECONDITION', 'slot is booked and cannot be deleted');
    if (await isHeld(client, slotId, rescueId)) {
      throw booked;
    }
    const slot = await lockSlot(client, slotId, rescueId);
    if (slot === undefined) {
      throw new HandlerError('NOT_FOUND', 'slot not found');
    }
    if (await isHeld(client, slotId)) {
      throw booked;
    }
    await cancelClosedHolders(client, publish, slotId);
    await client.query(`DELETE FROM visit_slots WHERE slot_id = $1`, [slotId]);
    publish(
      visitSlotActionTaken(slotId, {
        action: 'delete',
        actorUserId: principal.userId,
        details: { rescueId, visitType: slot.visit_type, mode: slot.mode },
      })
    );
  });

  return {};
}

// --- Adopter side --------------------------------------------------------

// The caller's own, non-draft, still-open application. `lock` takes a row lock, which
// serialises two requests on the same application. Not-the-owner is PERMISSION_DENIED for
// everyone, rescue staff and super_admin included.
async function loadOwnApplication(
  queryable: { query: HandlerDeps['pool']['query'] },
  principal: Principal,
  applicationId: string,
  lock: boolean
): Promise<ApplicationRow> {
  const { rows } = await queryable.query<ApplicationRow>(
    `SELECT user_id, rescue_id, status FROM applications
      WHERE application_id = $1 AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [applicationId]
  );
  const application = rows[0];
  if (application === undefined) {
    throw new HandlerError('NOT_FOUND', 'application not found');
  }
  if (application.user_id !== principal.userId) {
    throw new HandlerError('PERMISSION_DENIED', 'not your application');
  }
  if (application.status === 'draft') {
    throw new HandlerError('PERMISSION_DENIED', 'application is a draft');
  }
  if (CLOSED_STATUSES.has(application.status)) {
    throw new HandlerError('FAILED_PRECONDITION', `application is ${application.status}`);
  }
  return application;
}

export async function listAvailableVisitSlots(
  deps: HandlerDeps,
  principal: Principal,
  req: ListAvailableVisitSlotsRequest
): Promise<ListAvailableVisitSlotsResponse> {
  if (!requirePermission(principal, APPLICATIONS_VIEW)) {
    throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_VIEW}' required`);
  }
  const applicationId = requireUuid(req.applicationId, 'application_id');
  const visitType =
    req.visitType === undefined || req.visitType === '' ? null : parseVisitType(req.visitType);

  const application = await loadOwnApplication(deps.pool, principal, applicationId, false);

  const { rows } = await deps.pool.query<SlotRow>(
    `SELECT ${SLOT_COLUMNS}
       FROM visit_slots s
      WHERE s.rescue_id = $1
        AND s.starts_at > now()
        AND ($2::text IS NULL OR s.visit_type = $2)
        AND NOT ${SLOT_HELD}
      ORDER BY s.starts_at, s.slot_id
      LIMIT ${LIST_AVAILABLE_SLOTS_LIMIT}`,
    [application.rescue_id, visitType]
  );
  return { slots: rows.map(toAdopterSlot) };
}

type Publish = (event: { type: string; id: string; payload: unknown }) => void;

// Takes the locks a claim or a delete needs, in the order UpdateHomeVisit takes them (the visit
// row, then the slot, which the status-propagation trigger and the slot_id foreign key touch
// next): every open visit holding the slot first, then the slot. Any other order deadlocks with
// staff changing one of those visits. Returns undefined when the rescue has no such slot.
async function lockSlot(
  client: { query: HandlerDeps['pool']['query'] },
  slotId: string,
  rescueId: string
): Promise<Omit<SlotRow, 'booked'> | undefined> {
  const { rowCount } = await client.query(
    `SELECT 1 FROM visit_slots WHERE slot_id = $1 AND rescue_id = $2`,
    [slotId, rescueId]
  );
  if ((rowCount ?? 0) === 0) {
    return undefined;
  }
  await client.query(
    `SELECT visit_id FROM home_visits
      WHERE slot_id = $1 AND status IN ('scheduled', 'in_progress')
      ORDER BY visit_id
        FOR UPDATE`,
    [slotId]
  );
  // Lock the slot, then ask whether it is held in a separate statement: under READ COMMITTED
  // that statement sees what the slot's previous holder committed while this one waited on the
  // lock, which a subquery in the locking SELECT would not.
  const { rows } = await client.query<Omit<SlotRow, 'booked'>>(
    `SELECT s.slot_id, s.rescue_id, s.starts_at, s.duration_minutes, s.visit_type, s.mode,
            s.video_link, s.checker_user_id
       FROM visit_slots s
      WHERE s.slot_id = $1 AND s.rescue_id = $2
        FOR UPDATE OF s`,
    [slotId, rescueId]
  );
  return rows[0];
}

async function isHeld(
  client: { query: HandlerDeps['pool']['query'] },
  slotId: string,
  rescueId?: string
) {
  const { rows } = await client.query<{ held: boolean }>(
    `SELECT ${SLOT_HELD} AS held FROM visit_slots s
      WHERE s.slot_id = $1 AND ($2::uuid IS NULL OR s.rescue_id = $2)`,
    [slotId, rescueId ?? null]
  );
  return rows[0]?.held === true;
}

// Once a slot is known to be free of live holders, whatever open visit still points at it belongs
// to a withdrawn or rejected application that can no longer cancel it. Cancel those visits the
// way staff would (a status transition, an event and an audit row) so they do not linger as
// scheduled. This is a system action: no actor, no reason, and it is not an adopter change.
async function cancelClosedHolders(
  client: { query: HandlerDeps['pool']['query'] },
  publish: Publish,
  slotId: string
): Promise<void> {
  const { rows } = await client.query<{
    visit_id: string;
    application_id: string;
    status: string;
    visit_type: string;
    mode: string;
    scheduled_at: Date | null;
    user_id: string;
    rescue_id: string;
  }>(
    `SELECT v.visit_id, v.application_id, v.status, v.visit_type, v.mode, v.scheduled_at,
            a.user_id, a.rescue_id
       FROM home_visits v
       JOIN applications a ON a.application_id = v.application_id
      WHERE v.slot_id = $1 AND v.status IN ('scheduled', 'in_progress')
      ORDER BY v.visit_id`,
    [slotId]
  );
  for (const visit of rows) {
    await client.query(
      `INSERT INTO home_visit_status_transitions
         (transition_id, visit_id, from_status, to_status, transitioned_by, reason)
       VALUES ($1, $2, $3, 'cancelled', NULL, NULL)`,
      [randomUUID(), visit.visit_id, visit.status]
    );
    publish({
      type: 'applications.visitCancelled',
      id: `applications.visitCancelled.${visit.visit_id}`,
      payload: {
        visitId: visit.visit_id,
        applicationId: visit.application_id,
        adopterId: visit.user_id,
        rescueId: visit.rescue_id,
        slotId,
        visitType: visit.visit_type,
        mode: visit.mode,
        scheduledAt: visit.scheduled_at?.toISOString() ?? null,
      },
    });
    publish(
      homeVisitActionTaken(visit.visit_id, randomUUID(), {
        action: 'cancel',
        details: {
          applicationId: visit.application_id,
          rescueId: visit.rescue_id,
          slotId,
          reason: 'application_closed',
        },
      })
    );
  }
}

// Locks and validates a slot an adopter wants: it must belong to the application's rescue, be in
// the future and be free. Returns the locked row.
async function claimableSlot(
  client: { query: HandlerDeps['pool']['query'] },
  publish: Publish,
  slotId: string,
  rescueId: string
): Promise<SlotRow> {
  // An unlocked look first: a slot with a live holder is refused without touching that holder's
  // row. Locking it would put this transaction in a cycle with the holder's own transaction when
  // two bookings are being swapped (each holding its own visit row and waiting on the other's).
  if (await isHeld(client, slotId, rescueId)) {
    throw slotTaken();
  }
  const locked = await lockSlot(client, slotId, rescueId);
  if (locked === undefined) {
    throw new HandlerError('NOT_FOUND', 'slot not found');
  }
  if (locked.starts_at.getTime() <= Date.now()) {
    throw new HandlerError('FAILED_PRECONDITION', 'that slot is in the past');
  }
  if (await isHeld(client, slotId)) {
    throw slotTaken();
  }
  await cancelClosedHolders(client, publish, slotId);
  return { ...locked, booked: false };
}

// The wall-clock date and time the legacy home_visits columns carry, in the same zone migration
// 019 and UpdateHomeVisit use.
const LONDON_DATE = `(($1::timestamptz) AT TIME ZONE 'Europe/London')::date`;
const LONDON_TIME = `(($1::timestamptz) AT TIME ZONE 'Europe/London')::time`;

const visitEventPayload = (
  visit: VisitRow,
  application: ApplicationRow,
  applicationId: string
): Record<string, unknown> => ({
  visitId: visit.visit_id,
  applicationId,
  adopterId: application.user_id,
  rescueId: application.rescue_id,
  slotId: visit.slot_id,
  visitType: visit.visit_type,
  mode: visit.mode,
  scheduledAt: visit.scheduled_at?.toISOString() ?? null,
});

export async function bookVisitSlot(
  deps: HandlerDeps,
  principal: Principal,
  req: BookVisitSlotRequest
): Promise<BookVisitSlotResponse> {
  if (!requirePermission(principal, APPLICATIONS_UPDATE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_UPDATE}' required`);
  }
  const applicationId = requireUuid(req.applicationId, 'application_id');
  const slotId = requireUuid(req.slotId, 'slot_id');
  const key = randomUUID();

  const visit = await mapSlotConflict(() =>
    withTransaction(deps, async ({ client, publish }) => {
      const application = await loadOwnApplication(client, principal, applicationId, true);
      const slot = await claimableSlot(client, publish, slotId, application.rescue_id);

      const { rowCount } = await client.query(
        `SELECT 1 FROM home_visits
          WHERE application_id = $1 AND visit_type = $2 AND status IN ('scheduled', 'in_progress')`,
        [applicationId, slot.visit_type]
      );
      if ((rowCount ?? 0) > 0) {
        throw new HandlerError(
          'FAILED_PRECONDITION',
          'this application already has an open visit of that type, reschedule or cancel it'
        );
      }

      const visitId = randomUUID();
      const { rows } = await client.query<VisitRow>(
        `INSERT INTO home_visits
           (visit_id, application_id, scheduled_date, scheduled_time, scheduled_at, assigned_staff,
            status, visit_type, mode, video_link, slot_id, created_by, updated_by)
         VALUES ($2, $3, ${LONDON_DATE}, ${LONDON_TIME}, $1, $4, 'scheduled', $5, $6, $7, $8, $9, $9)
         RETURNING ${VISIT_COLUMNS}`,
        [
          slot.starts_at.toISOString(),
          visitId,
          applicationId,
          slot.checker_user_id,
          slot.visit_type,
          slot.mode,
          slot.video_link,
          slot.slot_id,
          principal.userId,
        ]
      );
      await client.query(
        `INSERT INTO home_visit_status_transitions
           (transition_id, visit_id, from_status, to_status, transitioned_by)
         VALUES ($1, $2, NULL, 'scheduled', $3)`,
        [randomUUID(), visitId, principal.userId]
      );

      const created = rows[0];
      publish({
        type: 'applications.visitBooked',
        id: `applications.visitBooked.${visitId}`,
        payload: {
          ...visitEventPayload(created, application, applicationId),
          assignedStaff: created.assigned_staff,
        },
      });
      publish(
        homeVisitActionTaken(visitId, key, {
          action: 'book',
          actorUserId: principal.userId,
          details: {
            applicationId,
            rescueId: application.rescue_id,
            slotId: slot.slot_id,
            visitType: slot.visit_type,
            mode: slot.mode,
          },
        })
      );
      return created;
    })
  );

  return { visit: toAdopterVisit(toHomeVisitRecord(visit)) };
}

// What a booking needs to be changed by its adopter, and the 24-hour rule evaluated by the
// database clock.
type BookingRow = VisitRow & { changeable: boolean };

async function loadChangeableBooking(
  client: { query: HandlerDeps['pool']['query'] },
  applicationId: string,
  visitId: string
): Promise<BookingRow> {
  const { rows } = await client.query<BookingRow>(
    `SELECT ${VISIT_COLUMNS},
            (scheduled_at IS NOT NULL AND scheduled_at - now() >= interval '24 hours') AS changeable
       FROM home_visits
      WHERE visit_id = $1 AND application_id = $2
        FOR UPDATE`,
    [visitId, applicationId]
  );
  const booking = rows[0];
  if (booking === undefined) {
    throw new HandlerError('NOT_FOUND', 'visit not found');
  }
  if (booking.slot_id === null) {
    throw new HandlerError(
      'FAILED_PRECONDITION',
      'this visit was not booked online, contact the rescue'
    );
  }
  if (booking.status !== 'scheduled') {
    throw new HandlerError('FAILED_PRECONDITION', `visit is already ${booking.status}`);
  }
  const { rows: changes } = await client.query<{ n: string }>(
    `SELECT COALESCE(SUM(reschedule_count), 0) + COUNT(*) FILTER (WHERE adopter_cancelled) AS n
       FROM home_visits WHERE application_id = $1`,
    [applicationId]
  );
  if (Number(changes[0].n) >= MAX_ADOPTER_CHANGES) {
    throw new HandlerError(
      'FAILED_PRECONDITION',
      `a booking can be rescheduled or cancelled at most ${MAX_ADOPTER_CHANGES} times per application, contact the rescue`
    );
  }
  if (!booking.changeable) {
    throw new HandlerError(
      'FAILED_PRECONDITION',
      'a booking can only be changed up to 24 hours before the visit, contact the rescue'
    );
  }
  return booking;
}

export async function rescheduleVisitBooking(
  deps: HandlerDeps,
  principal: Principal,
  req: RescheduleVisitBookingRequest
): Promise<RescheduleVisitBookingResponse> {
  if (!requirePermission(principal, APPLICATIONS_UPDATE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_UPDATE}' required`);
  }
  const applicationId = requireUuid(req.applicationId, 'application_id');
  const visitId = requireUuid(req.visitId, 'visit_id');
  const slotId = requireUuid(req.slotId, 'slot_id');
  const reason = requireReason(req.reason);
  const key = randomUUID();

  const visit = await mapSlotConflict(() =>
    withTransaction(deps, async ({ client, publish }) => {
      const application = await loadOwnApplication(client, principal, applicationId, true);
      const current = await loadChangeableBooking(client, applicationId, visitId);

      if (slotId === current.slot_id) {
        throw new HandlerError('INVALID_ARGUMENT', 'pick a different slot');
      }
      const slot = await claimableSlot(client, publish, slotId, application.rescue_id);
      if (slot.visit_type !== current.visit_type) {
        throw new HandlerError('INVALID_ARGUMENT', 'the new slot must be the same type of visit');
      }

      // The old slot's preset checker leaves with the old slot; one staff assigned by hand stays.
      const { rows: old } = await client.query<{
        checker_user_id: string | null;
        video_link: string | null;
      }>(`SELECT checker_user_id, video_link FROM visit_slots WHERE slot_id = $1`, [
        current.slot_id,
      ]);
      const keepsChecker =
        current.assigned_staff !== null && current.assigned_staff !== old[0]?.checker_user_id;
      const checker = slot.checker_user_id ?? (keepsChecker ? current.assigned_staff : null);
      // A link staff set by hand (one that is not the old slot's own) survives a slot that has
      // none; the old slot's link never travels, or it would be shared with whoever books that
      // slot next. An in-person slot carries no link.
      const handSetLink =
        current.video_link !== null && current.video_link !== old[0]?.video_link
          ? current.video_link
          : null;
      const videoLink = slot.mode === 'video' ? (slot.video_link ?? handSetLink) : null;

      const { rows } = await client.query<VisitRow>(
        `UPDATE home_visits
            SET slot_id = $2, scheduled_at = $1, scheduled_date = ${LONDON_DATE},
                scheduled_time = ${LONDON_TIME}, mode = $3, video_link = $4, assigned_staff = $5,
                reschedule_count = reschedule_count + 1, reschedule_reason = $6,
                reminder_sent_at = NULL,
                updated_by = $7, updated_at = now()
          WHERE visit_id = $8
          RETURNING ${VISIT_COLUMNS}`,
        [
          slot.starts_at.toISOString(),
          slot.slot_id,
          slot.mode,
          videoLink,
          checker,
          reason,
          principal.userId,
          visitId,
        ]
      );

      const moved = rows[0];
      await client.query(
        `INSERT INTO home_visit_reschedules
           (reschedule_id, visit_id, rescheduled_by, from_scheduled_at, to_scheduled_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [randomUUID(), visitId, principal.userId, current.scheduled_at, moved.scheduled_at]
      );
      publish({
        type: 'applications.visitRescheduled',
        id: `applications.visitRescheduled.${visitId}.${moved.reschedule_count}`,
        payload: {
          ...visitEventPayload(moved, application, applicationId),
          assignedStaff: moved.assigned_staff,
          previousSlotId: current.slot_id,
          previousScheduledAt: current.scheduled_at?.toISOString() ?? null,
          rescheduleCount: moved.reschedule_count,
        },
      });
      publish(
        homeVisitActionTaken(visitId, key, {
          action: 'reschedule',
          actorUserId: principal.userId,
          details: {
            applicationId,
            rescueId: application.rescue_id,
            previousSlotId: current.slot_id,
            slotId: slot.slot_id,
            rescheduleCount: moved.reschedule_count,
          },
        })
      );
      return moved;
    })
  );

  return { visit: toAdopterVisit(toHomeVisitRecord(visit)) };
}

export async function cancelVisitBooking(
  deps: HandlerDeps,
  principal: Principal,
  req: CancelVisitBookingRequest
): Promise<CancelVisitBookingResponse> {
  if (!requirePermission(principal, APPLICATIONS_UPDATE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_UPDATE}' required`);
  }
  const applicationId = requireUuid(req.applicationId, 'application_id');
  const visitId = requireUuid(req.visitId, 'visit_id');
  const reason = requireReason(req.reason);
  const key = randomUUID();

  const visit = await withTransaction(deps, async ({ client, publish }) => {
    const application = await loadOwnApplication(client, principal, applicationId, true);
    const current = await loadChangeableBooking(client, applicationId, visitId);

    await client.query(
      `UPDATE home_visits
          SET cancelled_reason = $1, adopter_cancelled = true, updated_by = $2, updated_at = now()
        WHERE visit_id = $3`,
      [reason, principal.userId, visitId]
    );
    // The reason stays on home_visits.cancelled_reason, which the GDPR erasure scrubs; the
    // transitions table is never scrubbed, so no adopter free text goes into it.
    // The AFTER INSERT trigger (migration 006) moves home_visits.status to 'cancelled', which also
    // takes the visit out of the open-slot unique index and so frees the slot.
    await client.query(
      `INSERT INTO home_visit_status_transitions
         (transition_id, visit_id, from_status, to_status, transitioned_by, reason)
       VALUES ($1, $2, 'scheduled', 'cancelled', $3, NULL)`,
      [randomUUID(), visitId, principal.userId]
    );
    const { rows } = await client.query<VisitRow>(
      `SELECT ${VISIT_COLUMNS} FROM home_visits WHERE visit_id = $1`,
      [visitId]
    );

    const cancelled = rows[0];
    publish({
      type: 'applications.visitCancelled',
      id: `applications.visitCancelled.${visitId}`,
      payload: visitEventPayload(cancelled, application, applicationId),
    });
    publish(
      homeVisitActionTaken(visitId, key, {
        action: 'cancel',
        actorUserId: principal.userId,
        details: {
          applicationId,
          rescueId: application.rescue_id,
          slotId: current.slot_id,
        },
      })
    );
    return cancelled;
  });

  return { visit: toAdopterVisit(toHomeVisitRecord(visit)) };
}
