// gRPC handlers — the adopter answers a post-adoption check-in (#1908).
//
// The dispatch job (jobs/adoption-check-in-dispatch.ts) stamps sent_at and
// tells the adopter. These handlers let that adopter list what is waiting and
// answer each check-in once with a mood and an optional note.
//
//   ListMyPendingCheckIns  applications.read; the caller's own sent,
//                          unanswered check-ins on still-adopted applications.
//   RespondToCheckIn       applications.update; only the adopter on the
//                          check-in may answer, and only once.
//
// Both are strictly self-scoped: the SQL filters on adopter_id = caller, so
// not even super_admin can read or answer someone else's check-in, and a
// check-in that is not the caller's reads as not found.
//
// The note is free text about the adopter's home: it is stored for the
// rescue's staff (#1909) and erased by the GDPR hook (gdpr/erase.ts), but it
// is never logged, never put on an event and never echoed in an error.

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import { APPLICATIONS_UPDATE, APPLICATIONS_VIEW } from '@adopt-dont-shop/lib.types';
import type {
  AdopterCheckIn,
  ListMyPendingCheckInsRequest,
  ListMyPendingCheckInsResponse,
  RespondToCheckInRequest,
  RespondToCheckInResponse,
} from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './adapter.js';
import { checkInResponded } from './audit.js';

export const CHECK_IN_MOODS = ['going_well', 'some_challenges', 'struggling'] as const;
export type CheckInMood = (typeof CHECK_IN_MOODS)[number];
export const MAX_CHECK_IN_NOTE_LENGTH = 1000;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CheckInRow = {
  check_in_id: string;
  application_id: string;
  adopter_id: string;
  rescue_id: string;
  pet_id: string;
  offset_days: number;
  due_at: Date;
  sent_at: Date | null;
  responded_at: Date | null;
  mood: string | null;
};

const CHECK_IN_COLUMNS = `c.check_in_id, c.application_id, c.adopter_id, c.rescue_id, c.pet_id,
       c.offset_days, c.due_at, c.sent_at, c.responded_at, c.mood`;

function toProto(row: CheckInRow): AdopterCheckIn {
  return {
    checkInId: row.check_in_id,
    applicationId: row.application_id,
    rescueId: row.rescue_id,
    petId: row.pet_id,
    offsetDays: row.offset_days,
    dueAt: row.due_at.toISOString(),
    sentAt: row.sent_at?.toISOString() ?? '',
    ...(row.responded_at !== null ? { respondedAt: row.responded_at.toISOString() } : {}),
    ...(row.mood !== null ? { mood: row.mood } : {}),
  };
}

const isMood = (mood: string): mood is CheckInMood =>
  (CHECK_IN_MOODS as readonly string[]).includes(mood);

// Blank means no note. Length is counted in characters (code points), the same
// way the gateway's JSON schema maxLength counts them.
function normaliseNote(note: string | undefined): string | null {
  if (note === undefined || note.trim() === '') {
    return null;
  }
  if ([...note].length > MAX_CHECK_IN_NOTE_LENGTH) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `note must be at most ${MAX_CHECK_IN_NOTE_LENGTH} characters`
    );
  }
  return note;
}

export async function listMyPendingCheckIns(
  deps: HandlerDeps,
  principal: Principal,
  _req: ListMyPendingCheckInsRequest
): Promise<ListMyPendingCheckInsResponse> {
  if (!requirePermission(principal, APPLICATIONS_VIEW)) {
    throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_VIEW}' required`);
  }

  const { rows } = await deps.pool.query<CheckInRow>(
    `SELECT ${CHECK_IN_COLUMNS}
       FROM adoption_check_ins c
       JOIN applications a ON a.application_id = c.application_id
      WHERE c.adopter_id = $1
        AND c.sent_at IS NOT NULL
        AND c.responded_at IS NULL
        AND a.status = 'adopted'
        AND a.deleted_at IS NULL
      ORDER BY c.due_at, c.check_in_id`,
    [principal.userId]
  );
  return { checkIns: rows.map(toProto) };
}

export async function respondToCheckIn(
  deps: HandlerDeps,
  principal: Principal,
  req: RespondToCheckInRequest
): Promise<RespondToCheckInResponse> {
  if (!requirePermission(principal, APPLICATIONS_UPDATE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_UPDATE}' required`);
  }
  if (!UUID_PATTERN.test(req.checkInId)) {
    throw new HandlerError('INVALID_ARGUMENT', 'check_in_id must be a UUID');
  }
  if (!isMood(req.mood)) {
    throw new HandlerError('INVALID_ARGUMENT', `mood must be one of ${CHECK_IN_MOODS.join(', ')}`);
  }
  const mood = req.mood;
  const note = normaliseNote(req.note);

  const answered = await withTransaction(deps, async ({ client, publish }) => {
    // Lock the row so two simultaneous answers serialise and the second sees
    // responded_at set.
    const { rows: locked } = await client.query<CheckInRow>(
      `SELECT ${CHECK_IN_COLUMNS}
         FROM adoption_check_ins c
         JOIN applications a ON a.application_id = c.application_id
        WHERE c.check_in_id = $1
          AND c.adopter_id = $2
          AND a.status = 'adopted'
          AND a.deleted_at IS NULL
          FOR UPDATE OF c`,
      [req.checkInId, principal.userId]
    );
    const current = locked[0];
    if (current === undefined) {
      throw new HandlerError('NOT_FOUND', 'check-in not found');
    }
    if (current.sent_at === null) {
      throw new HandlerError('FAILED_PRECONDITION', 'check-in has not been sent yet');
    }
    if (current.responded_at !== null) {
      throw new HandlerError('FAILED_PRECONDITION', 'check-in already answered');
    }

    const { rows } = await client.query<CheckInRow>(
      `UPDATE adoption_check_ins c
          SET responded_at = now(), mood = $2, note = $3
        WHERE c.check_in_id = $1
        RETURNING ${CHECK_IN_COLUMNS}`,
      [req.checkInId, mood, note]
    );
    const row = rows[0];

    const payload = {
      checkInId: row.check_in_id,
      applicationId: row.application_id,
      adopterId: row.adopter_id,
      rescueId: row.rescue_id,
      petId: row.pet_id,
      offsetDays: row.offset_days,
      mood,
      hasNote: note !== null,
      respondedAt: (row.responded_at ?? new Date()).toISOString(),
    };
    publish({
      type: 'applications.checkInResponded',
      id: `applications.checkInResponded.${row.check_in_id}`,
      payload,
    });
    if (mood === 'struggling') {
      publish({
        type: 'applications.checkInStruggling',
        id: `applications.checkInStruggling.${row.check_in_id}`,
        payload,
      });
    }
    publish(
      checkInResponded(row.check_in_id, {
        actorUserId: principal.userId,
        details: {
          applicationId: row.application_id,
          rescueId: row.rescue_id,
          mood,
          hasNote: note !== null,
        },
      })
    );

    return row;
  });

  return { checkIn: toProto(answered) };
}
