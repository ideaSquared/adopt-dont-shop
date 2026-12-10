// gRPC handlers — a referee answers a reference request (#1936, step 2 of #1754).
//
// The referee has no account and arrives through an emailed link, so both handlers are public:
// the principal is ignored (the gateway route is `public: true`), and the token IS the
// credential. Only its SHA-256 hash is stored and queried; the raw token is never logged, put
// on an event or echoed in an error.
//
//   GetReferenceRequest      is the token still answerable? returns when it expires.
//   SubmitReferenceResponse  record the answers once: stores them, sets the matching
//                            application_reference_checks row to completed, and publishes an
//                            applications.actionTaken audit event on commit.
//
// A token that cannot be answered is told apart by the status message so the form can say why:
//   NOT_FOUND           reference_request_invalid
//   FAILED_PRECONDITION reference_request_expired
//   ALREADY_EXISTS      reference_request_already_used
// A used token reads as used even once it has also expired.

import { withTransaction } from '@adopt-dont-shop/events';
import { ReferenceResponseSchema } from '@adopt-dont-shop/lib.validation';
import type { ApplicationsV1 } from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './adapter.js';
import { referenceRequestResponded } from './audit.js';
import { hashReferenceToken, REFERENCE_TOKEN_PATTERN } from './reference-request-tokens.js';

export const REFERENCE_REQUEST_INVALID = 'reference_request_invalid';
export const REFERENCE_REQUEST_EXPIRED = 'reference_request_expired';
export const REFERENCE_REQUEST_ALREADY_USED = 'reference_request_already_used';

type RequestRow = {
  request_id: string;
  application_id: string;
  reference_id: string;
  rescue_id: string;
  expires_at: Date;
  responded_at: Date | null;
  application_status: string;
  check_status: string;
};

const REQUEST_COLUMNS = `r.request_id, r.application_id, r.reference_id, a.rescue_id,
       r.expires_at, r.responded_at, a.status::text AS application_status,
       c.status::text AS check_status`;

// Joins shared by both lookups: the application (for its rescue and status) and the tracked
// referee (for the status staff have set on it).
const REQUEST_JOINS = `FROM application_reference_requests r
       JOIN applications a ON a.application_id = r.application_id
       JOIN application_reference_checks c
         ON c.application_id = r.application_id AND c.reference_id = r.reference_id`;

// A request on a closed application, or one staff have already marked failed, no longer takes
// an answer: it reads as invalid, and an answer must never overwrite the staff-set status.
const CLOSED_APPLICATION_STATUSES = new Set(['withdrawn', 'rejected']);
const isClosed = (row: RequestRow): boolean =>
  CLOSED_APPLICATION_STATUSES.has(row.application_status) || row.check_status === 'failed';

// A malformed token cannot match any stored hash, so skip the lookup.
const requireWellFormedToken = (token: string): void => {
  if (!REFERENCE_TOKEN_PATTERN.test(token)) {
    throw new HandlerError('NOT_FOUND', REFERENCE_REQUEST_INVALID);
  }
};

function requireAnswerable(row: RequestRow | undefined, now: Date): RequestRow {
  if (row === undefined) {
    throw new HandlerError('NOT_FOUND', REFERENCE_REQUEST_INVALID);
  }
  // An answered request keeps reading as used, so only unanswered ones are closed off.
  if (row.responded_at === null && isClosed(row)) {
    throw new HandlerError('NOT_FOUND', REFERENCE_REQUEST_INVALID);
  }
  if (row.responded_at !== null) {
    throw new HandlerError('ALREADY_EXISTS', REFERENCE_REQUEST_ALREADY_USED);
  }
  if (row.expires_at.getTime() <= now.getTime()) {
    throw new HandlerError('FAILED_PRECONDITION', REFERENCE_REQUEST_EXPIRED);
  }
  return row;
}

export async function getReferenceRequest(
  deps: HandlerDeps,
  _principal: unknown,
  req: ApplicationsV1.GetReferenceRequestRequest
): Promise<ApplicationsV1.GetReferenceRequestResponse> {
  requireWellFormedToken(req.token);

  const { rows } = await deps.pool.query<RequestRow>(
    `SELECT ${REQUEST_COLUMNS}
       ${REQUEST_JOINS}
      WHERE (r.token_hash = $1 OR r.reminder_token_hashes @> ARRAY[$1]::text[])
        AND a.deleted_at IS NULL`,
    [hashReferenceToken(req.token)]
  );
  const request = requireAnswerable(rows[0], new Date());
  return { expiresAt: request.expires_at.toISOString() };
}

export async function submitReferenceResponse(
  deps: HandlerDeps,
  _principal: unknown,
  req: ApplicationsV1.SubmitReferenceResponseRequest
): Promise<ApplicationsV1.SubmitReferenceResponseResponse> {
  requireWellFormedToken(req.token);

  const parsed = ReferenceResponseSchema.safeParse({
    knownForMonths: req.knownForMonths,
    relationship: req.relationship,
    suitabilityRating: req.suitabilityRating,
    concerns: req.concerns,
    consentToContact: req.consentToContact,
  });
  if (!parsed.success) {
    // Field names only: the values are the referee's personal data.
    const fields = [...new Set(parsed.error.issues.map(issue => issue.path.join('.')))];
    throw new HandlerError('INVALID_ARGUMENT', `invalid reference response: ${fields.join(', ')}`);
  }
  const response = parsed.data;

  const respondedAt = await withTransaction(deps, async ({ client, publish }) => {
    // Lock the row so two simultaneous answers serialise and the second sees responded_at set.
    const { rows } = await client.query<RequestRow>(
      `SELECT ${REQUEST_COLUMNS}
         ${REQUEST_JOINS}
        WHERE (r.token_hash = $1 OR r.reminder_token_hashes @> ARRAY[$1]::text[])
          AND a.deleted_at IS NULL
          FOR UPDATE OF r`,
      [hashReferenceToken(req.token)]
    );
    const request = requireAnswerable(rows[0], new Date());

    const { rows: answered } = await client.query<{ responded_at: Date }>(
      `UPDATE application_reference_requests
          SET responded_at = now(), response = $2::jsonb
        WHERE request_id = $1
        RETURNING responded_at`,
      [request.request_id, JSON.stringify(response)]
    );
    await client.query(
      `UPDATE application_reference_checks
          SET status = 'completed', updated_at = now()
        WHERE application_id = $1 AND reference_id = $2`,
      [request.application_id, request.reference_id]
    );

    publish(
      referenceRequestResponded(request.request_id, {
        requestId: request.request_id,
        applicationId: request.application_id,
        referenceId: request.reference_id,
        rescueId: request.rescue_id,
      })
    );
    return answered[0].responded_at;
  });

  return { respondedAt: respondedAt.toISOString() };
}
