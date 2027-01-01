// gRPC handler — SendReferenceRequest (#1937, step 3 of #1754).
//
// Rescue staff email a referee a one-time link to answer a reference request. In one transaction
// it: locks the referee's check, refuses a closed application, an erased adopter or a check that is
// already finished, enforces the per-referee cap, invalidates the earlier link, issues a new token,
// queues the email, moves the check to `contacted` and publishes an applications.actionTaken audit
// event.
//
// The raw token has one destination: the email. It is handed to service.notifications over a
// direct SendEmail call, never an event, so it never rides the outbox or NATS, and it is never
// stored (only its SHA-256 is), logged, returned or put in an audit payload. The referee's name
// and email are personal data and stay out of events and audit too: ids and counts only.
//
// The email is queued inside the transaction. If it cannot be queued the whole send rolls back:
// no request row, no cap used, the earlier link still works. SendEmail is called with an
// idempotency key (the request id), so a retried call cannot queue a second email.

import { withTransaction } from '@adopt-dont-shop/events';
import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { APPLICATIONS_PROCESS, type RescueId } from '@adopt-dont-shop/lib.types';
import {
  NotificationsV1,
  type ApplicationsV1,
  type SendReferenceRequestRequest,
} from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './adapter.js';
import { referenceRequestSent } from './audit.js';
import { type AuthClient } from './auth-client.js';
import { type ServiceLogger } from '../logger.js';
import { type NotificationsClient } from './notifications-client.js';
import { principalToMetadata } from './principal.js';
import {
  asString,
  findStoredReference,
  toReferenceCheck,
  type ApplicationRow,
  type CheckRow,
} from './reference-check-handlers.js';
import { issueReferenceRequest, REFERENCE_REQUEST_TTL_DAYS } from './reference-request-tokens.js';
import { type RescueClient } from './rescue-client.js';
import { SYSTEM_PRINCIPAL } from './system-principal.js';

// Sends to one referee, the first included. Resending only helps when the first mail went
// missing; more than this is chasing, which staff do by phone.
export const MAX_REFERENCE_REQUEST_SENDS = 3;

// The seeded template (notifications migration 012), asked for by name.
export const REFERENCE_REQUEST_TEMPLATE = 'reference_request';

// Where the referee answers: the adopter app, with the token as the last path segment.
export const REFERENCE_RESPONSE_PATH = '/reference-response';

export const REFERENCE_REQUEST_APPLICATION_CLOSED = 'reference_request_application_closed';
export const REFERENCE_REQUEST_ADOPTER_ERASED = 'reference_request_adopter_erased';
export const REFERENCE_REQUEST_CHECK_FINISHED = 'reference_request_check_finished';
export const REFERENCE_REQUEST_NO_EMAIL = 'reference_request_no_email';
export const REFERENCE_REQUEST_LIMIT_REACHED = 'reference_request_limit_reached';

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CLOSED_APPLICATION_STATUSES = new Set(['withdrawn', 'rejected']);

// Statuses staff cannot send a reference request on. The reminder job reuses this list, so a
// request is reminded (and its expiry reported) on exactly the applications it could be sent on.
export const REFERENCE_REQUEST_UNSENDABLE_STATUSES: ReadonlyArray<string> = [
  'draft',
  ...CLOSED_APPLICATION_STATUSES,
];
const FINISHED_CHECK_STATUSES = new Set(['completed', 'failed']);

// Why this referee cannot be sent a request, or null when they can. ListReferenceChecks uses it
// too, so what staff are shown and what the send accepts cannot drift apart.
export function referenceRequestRefusal(check: {
  status: string;
  email: string;
  sendCount: number;
}): string | null {
  if (FINISHED_CHECK_STATUSES.has(check.status)) {
    return REFERENCE_REQUEST_CHECK_FINISHED;
  }
  if (check.email.trim() === '') {
    return REFERENCE_REQUEST_NO_EMAIL;
  }
  return check.sendCount >= MAX_REFERENCE_REQUEST_SENDS ? REFERENCE_REQUEST_LIMIT_REACHED : null;
}

export type SendReferenceRequestDeps = {
  rescueClient: RescueClient;
  authClient: AuthClient;
  notificationsClient: NotificationsClient;
  // Origin of the adopter app, no trailing slash needed.
  frontendUrl: string;
  logger: ServiceLogger;
};

export type SendApplicationRow = ApplicationRow & {
  user_id: string;
  adopter_erased_at: Date | null;
};

type PersonalInfo = { firstName?: unknown };

// First name only: the referee is a third party, so the surname never goes in the email. The name
// comes from the adopter's account, because the form does not ask for it; answers that do hold one
// are the fallback. applications.applicant_name is not used: it joins first name and surname, so
// for an adopter with no first name its first word is the surname.
export function applicantFirstName(
  accountFirstName: string,
  application: Pick<SendApplicationRow, 'documents'>
): string {
  const answers = (application.documents as { answers?: { personalInfo?: PersonalInfo } } | null)
    ?.answers;
  const firstWord = (value: string): string => value.trim().split(/\s+/)[0] ?? '';
  return (
    firstWord(accountFirstName) ||
    firstWord(asString(answers?.personalInfo?.firstName)) ||
    'The applicant'
  );
}

const responseUrl = (frontendUrl: string, token: string): string =>
  `${frontendUrl.replace(/\/+$/, '')}${REFERENCE_RESPONSE_PATH}/${token}`;

// A draft is private to the applicant; staff reference work starts after submission. A withdrawn
// or rejected application is one the referee link already refuses to answer (#1936). Once the
// adopter has been erased nobody is asked about them, whatever the application still holds.
function requireOpenApplication({
  status,
  adopter_erased_at: adopterErasedAt,
}: Pick<SendApplicationRow, 'status' | 'adopter_erased_at'>): void {
  if (status === 'draft') {
    throw new HandlerError('PERMISSION_DENIED', 'application is a draft');
  }
  if (CLOSED_APPLICATION_STATUSES.has(status)) {
    throw new HandlerError('FAILED_PRECONDITION', REFERENCE_REQUEST_APPLICATION_CLOSED);
  }
  if (adopterErasedAt !== null) {
    throw new HandlerError('FAILED_PRECONDITION', REFERENCE_REQUEST_ADOPTER_ERASED);
  }
}

// Only the numeric status code is logged: the error text can echo the request.
const grpcCodeOf = (err: unknown): number =>
  typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'number'
    ? err.code
    : -1;

export const makeSendReferenceRequest =
  (sendDeps: SendReferenceRequestDeps) =>
  async (
    deps: HandlerDeps,
    principal: Principal,
    req: SendReferenceRequestRequest
  ): Promise<ApplicationsV1.SendReferenceRequestResponse> => {
    if (!UUID_PATTERN.test(req.applicationId)) {
      throw new HandlerError('INVALID_ARGUMENT', 'application_id must be a uuid');
    }
    if (req.referenceId === '') {
      throw new HandlerError('INVALID_ARGUMENT', 'reference_id is required');
    }

    const { rows } = await deps.pool.query<SendApplicationRow>(
      `SELECT rescue_id, user_id, documents, status::text AS status,
              adopter_erased_at
         FROM applications WHERE application_id = $1 AND deleted_at IS NULL`,
      [req.applicationId]
    );
    const application = rows[0];
    if (application === undefined) {
      throw new HandlerError('NOT_FOUND', 'application not found');
    }
    if (
      !requirePermission(principal, APPLICATIONS_PROCESS, {
        rescueId: application.rescue_id as RescueId,
      })
    ) {
      throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_PROCESS}' required`);
    }
    requireOpenApplication(application);

    const stored = findStoredReference(application, req.referenceId);

    const [rescue, accountFirstName] = await Promise.all([
      sendDeps.rescueClient
        .getRescue({ rescueId: application.rescue_id }, principalToMetadata(principal))
        .then(res => res.rescue)
        .catch((err: unknown) => {
          sendDeps.logger.error('reference request: rescue lookup failed', {
            grpcStatus: grpcCodeOf(err),
          });
          throw new HandlerError('UNAVAILABLE', 'could not read the rescue');
        }),
      sendDeps.authClient
        .getFirstName(application.user_id, principalToMetadata(principal))
        .catch((err: unknown) => {
          sendDeps.logger.error('reference request: applicant lookup failed', {
            grpcStatus: grpcCodeOf(err),
          });
          throw new HandlerError('UNAVAILABLE', 'could not read the applicant');
        }),
    ]);
    if (rescue === undefined || rescue.name === '') {
      throw new HandlerError('INTERNAL', 'rescue name unavailable');
    }

    const result = await withTransaction(deps, async ({ client, publish }) => {
      // Re-check the application under a share lock: a withdrawal, a rejection or an erasure of
      // the adopter that committed after the read above is seen here, and one still in flight
      // finishes before this send goes on. An erasure that starts later waits for this send.
      const { rows: locked } = await client.query<
        Pick<SendApplicationRow, 'status' | 'adopter_erased_at'>
      >(
        `SELECT status::text AS status, adopter_erased_at FROM applications
          WHERE application_id = $1 AND deleted_at IS NULL
            FOR SHARE`,
        [req.applicationId]
      );
      if (locked[0] === undefined) {
        throw new HandlerError('NOT_FOUND', 'application not found');
      }
      requireOpenApplication(locked[0]);

      // Seed the tracked referee on first touch, then lock it so two sends to the same referee
      // serialise and the cap holds under concurrency. A reference id that names no referee on
      // the application, and has no row yet, seeds nothing.
      if (stored !== undefined) {
        await client.query(
          `INSERT INTO application_reference_checks
           (application_id, reference_id, name, email, relationship)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (application_id, reference_id) DO NOTHING`,
          [
            req.applicationId,
            req.referenceId,
            asString(stored?.name),
            asString(stored?.email),
            asString(stored?.relationship),
          ]
        );
      }
      const { rows: checks } = await client.query<CheckRow>(
        `SELECT reference_id, application_id, name, email, relationship, status::text AS status,
                notes, contacted_at, contacted_by
           FROM application_reference_checks
          WHERE application_id = $1 AND reference_id = $2
            FOR UPDATE`,
        [req.applicationId, req.referenceId]
      );
      const check = checks[0];
      if (check === undefined) {
        throw new HandlerError('NOT_FOUND', 'reference not found');
      }

      const { rows: counted } = await client.query<{ sent: number }>(
        `SELECT count(*)::int AS sent FROM application_reference_requests
          WHERE application_id = $1 AND reference_id = $2`,
        [req.applicationId, req.referenceId]
      );
      const refusal = referenceRequestRefusal({
        status: check.status,
        email: check.email,
        sendCount: counted[0].sent,
      });
      if (refusal !== null) {
        throw new HandlerError('FAILED_PRECONDITION', refusal);
      }

      // Resending invalidates the earlier link: with no hash on file it can no longer be found.
      await client.query(
        `UPDATE application_reference_requests
            SET token_hash = NULL, reminder_token_hashes = NULL
          WHERE application_id = $1 AND reference_id = $2
            AND responded_at IS NULL AND token_hash IS NOT NULL`,
        [req.applicationId, req.referenceId]
      );
      const issued = await issueReferenceRequest(client, {
        applicationId: req.applicationId,
        referenceId: req.referenceId,
      });

      try {
        await sendDeps.notificationsClient.sendEmail(
          {
            toEmail: check.email,
            ccEmails: [],
            bccEmails: [],
            metadataJson: '',
            tags: ['reference_request'],
            templateId: REFERENCE_REQUEST_TEMPLATE,
            templateDataJson: JSON.stringify({
              rescueName: rescue.name,
              applicantFirstName: applicantFirstName(accountFirstName, application),
              responseUrl: responseUrl(sendDeps.frontendUrl, issued.token),
              expiryDays: REFERENCE_REQUEST_TTL_DAYS,
            }),
            type: NotificationsV1.EmailType.EMAIL_TYPE_TRANSACTIONAL,
            priority: NotificationsV1.EmailPriority.EMAIL_PRIORITY_NORMAL,
            idempotencyKey: `reference-request.${issued.requestId}`,
          },
          principalToMetadata(SYSTEM_PRINCIPAL)
        );
      } catch (err) {
        // The cause can echo the request (the address, the link): log only its status code.
        sendDeps.logger.error('reference request: queueing the email failed', {
          grpcStatus: grpcCodeOf(err),
        });
        throw new HandlerError('UNAVAILABLE', 'could not queue the reference request email');
      }

      const { rows: updated } = await client.query<CheckRow>(
        `UPDATE application_reference_checks
            SET status = 'contacted', contacted_at = now(), contacted_by = $3, updated_at = now()
          WHERE application_id = $1 AND reference_id = $2
          RETURNING reference_id, application_id, name, email, relationship,
                    status::text AS status, notes, contacted_at, contacted_by`,
        [req.applicationId, req.referenceId, principal.userId]
      );

      const sendCount = counted[0].sent + 1;
      publish(
        referenceRequestSent(issued.requestId, {
          actorUserId: principal.userId,
          details: {
            requestId: issued.requestId,
            applicationId: req.applicationId,
            referenceId: req.referenceId,
            rescueId: application.rescue_id,
            sendCount,
          },
        })
      );
      return { reference: updated[0], expiresAt: issued.expiresAt, sendCount };
    });

    return {
      reference: toReferenceCheck(result.reference),
      expiresAt: result.expiresAt.toISOString(),
      sendCount: result.sendCount,
      maxSends: MAX_REFERENCE_REQUEST_SENDS,
    };
  };
