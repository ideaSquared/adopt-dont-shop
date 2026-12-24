// gRPC handlers for placement request broadcasts (#1925): staff ask "who can take this animal?"
// and the rescue's matching fosters answer.
//
//   - CreateFosterRequest picks the recipients: approved fosters of the same rescue who are
//     available, contactable, have capacity, take the pet's species and size, and are free on
//     needed_by. It is rate limited per rescue and per foster (below). Recipients are never
//     taken from the caller.
//   - RespondToFosterRequest is open only to the fosters the request went to, and only while it
//     is open.
//   - GetFosterRequest / ListFosterRequests / CloseFosterRequest are gated with
//     `foster.request.send` scoped to the request's rescue. A recipient may also read the request
//     they were sent, with only their own reply.
//   - `message` and `note` are free text: they never go into an event or an audit payload. The
//     events carry ids only; the notification names no one.

import { randomUUID } from 'node:crypto';

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import { FOSTER_REQUEST_SEND, type RescueId } from '@adopt-dont-shop/lib.types';
import {
  PetsV1,
  RescueV1,
  type CloseFosterRequestRequest,
  type CloseFosterRequestResponse,
  type CreateFosterRequestRequest,
  type CreateFosterRequestResponse,
  type FosterRequest,
  type FosterRequestResponse,
  type GetFosterRequestRequest,
  type GetFosterRequestResponse,
  type ListFosterRequestsRequest,
  type ListFosterRequestsResponse,
  type RespondToFosterRequestRequest,
  type RespondToFosterRequestResponse,
} from '@adopt-dont-shop/proto';
import type { Pool } from 'pg';

import { rescueActionTaken } from './audit.js';
import { requireDay, requireId } from './foster-profile-handlers.js';
import { HandlerError, type HandlerDeps } from './handlers.js';
import type { PetsClient } from './pets-client.js';
import { principalToMetadata } from './principal.js';

// Per rescue and per foster, over a rolling 24 hours.
export const MAX_REQUESTS_PER_RESCUE_PER_DAY = 5;
export const MAX_REQUESTS_PER_FOSTER_PER_DAY = 2;
const MAX_RECIPIENTS = 200;
const LIST_LIMIT = 100;
const MAX_MESSAGE_LENGTH = 1000;
const MAX_NOTE_LENGTH = 500;
const PETS_GRPC_NOT_FOUND = 5;
const PETS_GRPC_PERMISSION_DENIED = 7;

type RequestStatus = 'open' | 'filled' | 'cancelled';
type Answer = 'can_take' | 'cannot';

type RequestRow = {
  request_id: string;
  rescue_id: string;
  pet_id: string;
  message: string;
  species: string;
  size: string;
  needed_by: string;
  status: RequestStatus;
  created_by: string | null;
  created_at: Date;
  closed_at: Date | null;
  recipient_count: number;
};

type ResponseRow = {
  request_id: string;
  user_id: string;
  answer: Answer;
  note: string | null;
  responded_at: Date;
};

const REQUEST_COLUMNS = `r.request_id, r.rescue_id, r.pet_id, r.message, r.species, r.size,
  to_char(r.needed_by, 'YYYY-MM-DD') AS needed_by, r.status, r.created_by, r.created_at, r.closed_at,
  (SELECT count(*)::int FROM rescue.foster_request_recipients c
    WHERE c.request_id = r.request_id) AS recipient_count`;

const RESPONSE_COLUMNS = 'request_id, user_id, answer, note, responded_at';

const STATUS_TO_PROTO: Record<RequestStatus, RescueV1.FosterRequestStatus> = {
  open: RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_OPEN,
  filled: RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_FILLED,
  cancelled: RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_CANCELLED,
};

const ANSWER_TO_PROTO: Record<Answer, RescueV1.FosterRequestAnswer> = {
  can_take: RescueV1.FosterRequestAnswer.FOSTER_REQUEST_ANSWER_CAN_TAKE,
  cannot: RescueV1.FosterRequestAnswer.FOSTER_REQUEST_ANSWER_CANNOT,
};

const statusFromProto = (status: RescueV1.FosterRequestStatus): RequestStatus | null => {
  switch (status) {
    case RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_OPEN:
      return 'open';
    case RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_FILLED:
      return 'filled';
    case RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_CANCELLED:
      return 'cancelled';
    default:
      return null;
  }
};

const answerFromProto = (answer: RescueV1.FosterRequestAnswer): Answer | null => {
  switch (answer) {
    case RescueV1.FosterRequestAnswer.FOSTER_REQUEST_ANSWER_CAN_TAKE:
      return 'can_take';
    case RescueV1.FosterRequestAnswer.FOSTER_REQUEST_ANSWER_CANNOT:
      return 'cannot';
    default:
      return null;
  }
};

const responseToProto = (row: ResponseRow): FosterRequestResponse => ({
  requestId: row.request_id,
  userId: row.user_id,
  answer: ANSWER_TO_PROTO[row.answer],
  note: row.note ?? undefined,
  respondedAt: row.responded_at.toISOString(),
});

const requestToProto = (row: RequestRow, responses: ResponseRow[]): FosterRequest => ({
  requestId: row.request_id,
  rescueId: row.rescue_id,
  petId: row.pet_id,
  message: row.message,
  species: row.species,
  size: row.size,
  neededBy: row.needed_by,
  status: STATUS_TO_PROTO[row.status],
  createdBy: row.created_by ?? '',
  createdAt: row.created_at.toISOString(),
  closedAt: row.closed_at?.toISOString(),
  recipientCount: row.recipient_count,
  responses: responses.map(responseToProto),
});

// Replies for these requests, oldest first, optionally only one foster's.
const loadResponses = async (
  db: Pick<Pool, 'query'>,
  requestIds: string[],
  onlyUserId?: string
): Promise<Map<string, ResponseRow[]>> => {
  const res = await db.query<ResponseRow>(
    `SELECT ${RESPONSE_COLUMNS} FROM rescue.foster_request_responses
      WHERE request_id = ANY($1::uuid[]) AND ($2::uuid IS NULL OR user_id = $2::uuid)
      ORDER BY responded_at, user_id`,
    [requestIds, onlyUserId ?? null]
  );
  return res.rows.reduce(
    (byRequest, row) =>
      byRequest.set(row.request_id, [...(byRequest.get(row.request_id) ?? []), row]),
    new Map<string, ResponseRow[]>()
  );
};

const staffView = async (db: Pick<Pool, 'query'>, rows: RequestRow[]): Promise<FosterRequest[]> => {
  const responses = await loadResponses(
    db,
    rows.map(row => row.request_id)
  );
  return rows.map(row => requestToProto(row, responses.get(row.request_id) ?? []));
};

const canSend = (principal: Principal, rescueId: string): boolean =>
  requirePermission(principal, FOSTER_REQUEST_SEND, { rescueId: rescueId as RescueId });

const requireSend = (principal: Principal, rescueId: string): void => {
  if (!canSend(principal, rescueId)) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${FOSTER_REQUEST_SEND}' required for this rescue`
    );
  }
};

// A recipient who is still a foster of the request's rescue. A foster whose profile was removed
// (erased, or no longer approved there) no longer sees or answers the request.
const isCurrentRecipient = async (
  db: Pick<Pool, 'query'>,
  request: RequestRow,
  userId: string
): Promise<boolean> => {
  const res = await db.query(
    `SELECT 1 FROM rescue.foster_request_recipients c
       JOIN rescue.foster_profiles p ON p.rescue_id = $2 AND p.user_id = c.user_id
      WHERE c.request_id = $1 AND c.user_id = $3`,
    [request.request_id, request.rescue_id, userId]
  );
  return res.rows.length > 0;
};

// Someone with no business with a request is told it does not exist, so ids cannot be probed.
const notFound = () => new HandlerError('NOT_FOUND', 'foster request not found');

const loadRequest = async (
  db: Pick<Pool, 'query'>,
  requestId: string,
  lock = false
): Promise<RequestRow> => {
  const res = await db.query<RequestRow>(
    `SELECT ${REQUEST_COLUMNS} FROM rescue.foster_requests r WHERE r.request_id = $1
      ${lock ? 'FOR UPDATE OF r' : ''}`,
    [requestId]
  );
  const row = res.rows[0];
  if (!row) {
    throw new HandlerError('NOT_FOUND', 'foster request not found');
  }
  return row;
};

// --- CreateFosterRequest ---------------------------------------------

// The pet's species and size, from service.pets. The pet must belong to the rescue: a staffer
// must not be able to broadcast about another rescue's animal.
const resolvePetCriteria = async (
  petsClient: PetsClient,
  principal: Principal,
  petId: string,
  rescueId: string
): Promise<{ species: string; size: string }> => {
  const notInRescue = new HandlerError('INVALID_ARGUMENT', 'pet_id is not a pet of this rescue');
  const res = await petsClient.getPet({ petId }, principalToMetadata(principal)).catch(err => {
    const code = (err as { code?: number }).code;
    if (code === PETS_GRPC_NOT_FOUND || code === PETS_GRPC_PERMISSION_DENIED) {
      throw notInRescue;
    }
    throw new HandlerError('INTERNAL', 'failed to resolve pet');
  });
  if (res.pet?.rescueId !== rescueId) {
    throw notInRescue;
  }
  const species = PetsV1.petTypeToJSON(res.pet.type).slice('PET_TYPE_'.length).toLowerCase();
  const size = PetsV1.petSizeToJSON(res.pet.size).slice('PET_SIZE_'.length).toLowerCase();
  if (
    res.pet.type === PetsV1.PetType.PET_TYPE_UNSPECIFIED ||
    res.pet.size === PetsV1.PetSize.PET_SIZE_UNSPECIFIED
  ) {
    throw new HandlerError(
      'FAILED_PRECONDITION',
      'the pet needs a type and a size before a request'
    );
  }
  return { species, size };
};

export function makeCreateFosterRequest(
  petsClient: PetsClient
): (
  deps: HandlerDeps,
  principal: Principal,
  req: CreateFosterRequestRequest
) => Promise<CreateFosterRequestResponse> {
  return async (deps, principal, req) => {
    const rescueId = requireId(req.rescueId, 'rescue_id');
    const petId = requireId(req.petId, 'pet_id');
    requireSend(principal, rescueId);
    const message = req.message.trim();
    if (!message || message.length > MAX_MESSAGE_LENGTH) {
      throw new HandlerError(
        'INVALID_ARGUMENT',
        `message is required and must be at most ${MAX_MESSAGE_LENGTH} characters`
      );
    }
    const neededBy = requireDay(req.neededBy, 'needed_by');
    if (neededBy < new Date().toISOString().slice(0, 10)) {
      throw new HandlerError('INVALID_ARGUMENT', 'needed_by must not be in the past');
    }
    const { species, size } = await resolvePetCriteria(petsClient, principal, petId, rescueId);

    const requestId = randomUUID();
    const row = await withTransaction(deps, async ({ client, publish }) => {
      // One broadcast at a time per rescue, so two staff cannot both slip under the limit.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `foster-request:${rescueId}`,
      ]);
      const sentToday = await client.query<{ sent: number }>(
        `SELECT count(*)::int AS sent FROM rescue.foster_requests
          WHERE rescue_id = $1 AND created_at > now() - interval '24 hours'`,
        [rescueId]
      );
      if ((sentToday.rows[0]?.sent ?? 0) >= MAX_REQUESTS_PER_RESCUE_PER_DAY) {
        throw new HandlerError(
          'FAILED_PRECONDITION',
          `a rescue can send at most ${MAX_REQUESTS_PER_RESCUE_PER_DAY} placement requests a day`
        );
      }

      const inserted = await client.query<RequestRow>(
        `INSERT INTO rescue.foster_requests
           (request_id, rescue_id, pet_id, message, species, size, needed_by, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING request_id, rescue_id, pet_id, message, species, size,
           to_char(needed_by, 'YYYY-MM-DD') AS needed_by, status, created_by, created_at,
           closed_at, 0 AS recipient_count`,
        [requestId, rescueId, petId, message, species, size, neededBy, principal.userId]
      );
      const created = inserted.rows[0];
      if (!created) {
        throw new HandlerError('INTERNAL', 'foster request insert returned no rows');
      }

      // The per-foster limit spans rescues, so the per-rescue lock is not enough: broadcasts from
      // different rescues can reach the same foster. Lock every candidate, in one fixed order so
      // two broadcasts cannot deadlock; the insert below then counts after the other commits.
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended('foster-request-user:' || u.user_id, 0))
           FROM (SELECT user_id::text AS user_id FROM rescue.foster_profiles
                  WHERE rescue_id = $1 ORDER BY user_id::text) u`,
        [rescueId]
      );

      // Matching v1: species, size, capacity above zero, date window. A foster already sent the
      // per-foster limit in the last 24 hours is skipped, not an error.
      const recipients = await client.query<{ user_id: string }>(
        `INSERT INTO rescue.foster_request_recipients (request_id, user_id)
         SELECT $1, p.user_id FROM rescue.foster_profiles p
          WHERE p.rescue_id = $2
            AND p.status = 'available' AND p.contactable AND p.capacity > 0
            AND $3 = ANY(p.species) AND $4 = ANY(p.sizes)
            AND (p.available_from IS NULL OR p.available_from <= $5::date)
            AND (p.available_until IS NULL OR p.available_until >= $5::date)
            AND (SELECT count(*) FROM rescue.foster_request_recipients c
                  WHERE c.user_id = p.user_id AND c.created_at > now() - interval '24 hours') < $6
          ORDER BY p.created_at, p.user_id
          LIMIT $7
         RETURNING user_id`,
        [
          requestId,
          rescueId,
          species,
          size,
          neededBy,
          MAX_REQUESTS_PER_FOSTER_PER_DAY,
          MAX_RECIPIENTS,
        ]
      );
      const recipientUserIds = recipients.rows.map(r => r.user_id);

      if (recipientUserIds.length > 0) {
        publish({
          type: 'rescue.fosterRequestSent',
          id: `rescue.fosterRequestSent.${requestId}`,
          payload: {
            requestId,
            rescueId,
            petId,
            species,
            size,
            neededBy,
            recipientUserIds,
            sentAt: created.created_at.toISOString(),
          },
        });
      }
      publish(
        rescueActionTaken(requestId, {
          aggregateType: 'foster_request',
          aggregateId: requestId,
          action: 'broadcast',
          actorUserId: principal.userId,
          details: { rescueId, petId, species, size, recipientCount: recipientUserIds.length },
        })
      );
      return { ...created, recipient_count: recipientUserIds.length };
    });

    return { request: requestToProto(row, []) };
  };
}

// --- RespondToFosterRequest ------------------------------------------

export async function respondToFosterRequest(
  deps: HandlerDeps,
  principal: Principal,
  req: RespondToFosterRequestRequest
): Promise<RespondToFosterRequestResponse> {
  const requestId = requireId(req.requestId, 'request_id');
  const answer = answerFromProto(req.answer);
  if (!answer) {
    throw new HandlerError('INVALID_ARGUMENT', 'answer must be can_take or cannot');
  }
  const note = req.note?.trim() || null;
  if (note && note.length > MAX_NOTE_LENGTH) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `note must be at most ${MAX_NOTE_LENGTH} characters`
    );
  }

  const row = await withTransaction(deps, async ({ client, publish }) => {
    const request = await loadRequest(client, requestId, true);
    if (!(await isCurrentRecipient(client, request, principal.userId))) {
      throw notFound();
    }
    if (request.status !== 'open') {
      throw new HandlerError('FAILED_PRECONDITION', 'this request is closed');
    }

    const saved = await client.query<ResponseRow>(
      `INSERT INTO rescue.foster_request_responses (request_id, user_id, answer, note)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (request_id, user_id)
       DO UPDATE SET answer = EXCLUDED.answer, note = EXCLUDED.note, responded_at = now()
       RETURNING ${RESPONSE_COLUMNS}`,
      [requestId, principal.userId, answer, note]
    );
    const response = saved.rows[0];
    if (!response) {
      throw new HandlerError('INTERNAL', 'foster request response upsert returned no rows');
    }

    publish(
      rescueActionTaken(`${principal.userId}.${response.responded_at.toISOString()}`, {
        aggregateType: 'foster_request',
        aggregateId: requestId,
        action: 'respond',
        actorUserId: principal.userId,
        details: { rescueId: request.rescue_id, answer },
      })
    );
    return response;
  });

  return { response: responseToProto(row) };
}

// --- GetFosterRequest ------------------------------------------------

export async function getFosterRequest(
  deps: HandlerDeps,
  principal: Principal,
  req: GetFosterRequestRequest
): Promise<GetFosterRequestResponse> {
  const requestId = requireId(req.requestId, 'request_id');
  const row = await loadRequest(deps.pool, requestId);

  if (canSend(principal, row.rescue_id)) {
    const [request] = await staffView(deps.pool, [row]);
    return { request };
  }
  if (!(await isCurrentRecipient(deps.pool, row, principal.userId))) {
    throw notFound();
  }
  const own = await loadResponses(deps.pool, [requestId], principal.userId);
  return { request: requestToProto(row, own.get(requestId) ?? []) };
}

// --- ListFosterRequests ----------------------------------------------

export async function listFosterRequests(
  deps: HandlerDeps,
  principal: Principal,
  req: ListFosterRequestsRequest
): Promise<ListFosterRequestsResponse> {
  const rescueId = requireId(req.rescueId, 'rescue_id');
  requireSend(principal, rescueId);
  const status = statusFromProto(req.statusFilter);

  const res = await deps.pool.query<RequestRow>(
    `SELECT ${REQUEST_COLUMNS} FROM rescue.foster_requests r
      WHERE r.rescue_id = $1 AND ($2::text IS NULL OR r.status = $2)
      ORDER BY r.created_at DESC, r.request_id
      LIMIT $3`,
    [rescueId, status, LIST_LIMIT]
  );
  return { requests: await staffView(deps.pool, res.rows) };
}

// --- CloseFosterRequest ----------------------------------------------

export async function closeFosterRequest(
  deps: HandlerDeps,
  principal: Principal,
  req: CloseFosterRequestRequest
): Promise<CloseFosterRequestResponse> {
  const requestId = requireId(req.requestId, 'request_id');
  const status = statusFromProto(req.status);
  if (!status || status === 'open') {
    throw new HandlerError('INVALID_ARGUMENT', 'status must be filled or cancelled');
  }

  const request = await withTransaction(deps, async ({ client, publish }) => {
    const current = await loadRequest(client, requestId, true);
    if (!canSend(principal, current.rescue_id)) {
      throw notFound();
    }
    if (current.status !== 'open') {
      throw new HandlerError('FAILED_PRECONDITION', 'this request is already closed');
    }
    const closed = await client.query<{ closed_at: Date }>(
      `UPDATE rescue.foster_requests SET status = $2, closed_at = now()
        WHERE request_id = $1 RETURNING closed_at`,
      [requestId, status]
    );
    const closedAt = closed.rows[0]?.closed_at;
    if (!closedAt) {
      throw new HandlerError('INTERNAL', 'foster request close returned no rows');
    }
    if (status === 'filled') {
      // Assign creates the placement before closing the request, so the foster with the pet's
      // active placement is the one chosen; everyone else who offered is told it is not needed.
      const others = await client.query<{ user_id: string }>(
        `SELECT r.user_id FROM rescue.foster_request_responses r
          WHERE r.request_id = $1 AND r.answer = 'can_take'
            AND NOT EXISTS (
              SELECT 1 FROM rescue.foster_placements p
               WHERE p.pet_id = $2 AND p.foster_user_id = r.user_id
                 AND p.status = 'active' AND p.deleted_at IS NULL)
          ORDER BY r.user_id`,
        [requestId, current.pet_id]
      );
      const notifyUserIds = others.rows.map(r => r.user_id);
      if (notifyUserIds.length > 0) {
        publish({
          type: 'rescue.fosterRequestFilled',
          id: `rescue.fosterRequestFilled.${requestId}`,
          payload: {
            requestId,
            rescueId: current.rescue_id,
            petId: current.pet_id,
            notifyUserIds,
            filledAt: closedAt.toISOString(),
          },
        });
      }
    }
    publish(
      rescueActionTaken(requestId, {
        aggregateType: 'foster_request',
        aggregateId: requestId,
        action: 'close',
        actorUserId: principal.userId,
        details: { rescueId: current.rescue_id, status },
      })
    );
    return { ...current, status, closed_at: closedAt };
  });

  const [view] = await staffView(deps.pool, [request]);
  return { request: view };
}
