// gRPC handler — the rescue's staff read their adopters' check-ins (#1909).
//
//   ListCheckIns  applications.read scoped to request.rescue_id, AND the
//                 caller must be a member of that rescue. super_admin is not
//                 let through: the note is only for that rescue's staff.
//
// Lists sent check-ins (answered or not) on the rescue's live applications,
// most recent activity first. needs_attention_only narrows to struggling
// answers, the "flagged" list.
//
// The note is free text about the adopter's home. It is returned to the
// rescue's staff only, and never logged or echoed in an error.

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { APPLICATIONS_VIEW, type RescueId } from '@adopt-dont-shop/lib.types';
import type {
  ListCheckInsRequest,
  ListCheckInsResponse,
  RescueCheckIn,
} from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './adapter.js';

export const DEFAULT_CHECK_IN_PAGE_SIZE = 20;
export const MAX_CHECK_IN_PAGE_SIZE = 100;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RescueCheckInRow = {
  check_in_id: string;
  application_id: string;
  adopter_id: string;
  pet_id: string;
  offset_days: number;
  due_at: Date;
  sent_at: Date;
  responded_at: Date | null;
  mood: string | null;
  note: string | null;
};

function toProto(row: RescueCheckInRow): RescueCheckIn {
  return {
    checkInId: row.check_in_id,
    applicationId: row.application_id,
    adopterId: row.adopter_id,
    petId: row.pet_id,
    offsetDays: row.offset_days,
    dueAt: row.due_at.toISOString(),
    sentAt: row.sent_at.toISOString(),
    ...(row.responded_at !== null ? { respondedAt: row.responded_at.toISOString() } : {}),
    ...(row.mood !== null ? { mood: row.mood } : {}),
    ...(row.note !== null ? { note: row.note } : {}),
  };
}

// The explicit rescueId check keeps super_admin (who passes every
// requirePermission) out, as the issue's approved decision requires.
function isRescueMember(principal: Principal, rescueId: string): boolean {
  return (
    principal.rescueId === rescueId &&
    // RescueId is a branded string with no runtime form; the equality above
    // already ties it to the caller's own rescue.
    requirePermission(principal, APPLICATIONS_VIEW, { rescueId: rescueId as RescueId })
  );
}

const MATCHING = `FROM adoption_check_ins c
       JOIN applications a ON a.application_id = c.application_id
      WHERE c.rescue_id = $1
        AND c.sent_at IS NOT NULL
        AND a.deleted_at IS NULL
        AND ($2::boolean IS FALSE OR c.mood = 'struggling')`;

export async function listCheckIns(
  deps: HandlerDeps,
  principal: Principal,
  req: ListCheckInsRequest
): Promise<ListCheckInsResponse> {
  if (!isRescueMember(principal, req.rescueId)) {
    throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_VIEW}' required for this rescue`);
  }
  if (!UUID_PATTERN.test(req.rescueId)) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id must be a UUID');
  }
  const limit = Math.min(req.limit || DEFAULT_CHECK_IN_PAGE_SIZE, MAX_CHECK_IN_PAGE_SIZE);
  const page = Math.max(req.page || 1, 1);

  const filter = [req.rescueId, req.needsAttentionOnly];
  const [{ rows }, { rows: counted }] = await Promise.all([
    deps.pool.query<RescueCheckInRow>(
      `SELECT c.check_in_id, c.application_id, c.adopter_id, c.pet_id, c.offset_days,
              c.due_at, c.sent_at, c.responded_at, c.mood, c.note
         ${MATCHING}
        ORDER BY COALESCE(c.responded_at, c.sent_at) DESC, c.check_in_id
        LIMIT $3 OFFSET $4`,
      [...filter, limit, (page - 1) * limit]
    ),
    deps.pool.query<{ total: string }>(`SELECT count(*) AS total ${MATCHING}`, filter),
  ]);

  return { checkIns: rows.map(toProto), total: Number(counted[0]?.total ?? 0) };
}
