// Reference request reminder and expiry (#1938, step 4 of #1754).
//
// Two jobs over application_reference_requests, both idempotent through a stamp set in the same
// transaction as the work (migration 027):
//
//   - sendReferenceRequestReminders: a request staff sent, still unanswered REFERENCE_REMINDER_
//     AFTER_DAYS later and not yet expired, gets ONE reminder email. Only the SHA-256 of a token
//     is stored, so the reminder cannot repeat the first link: it swaps in a fresh token on the
//     same request (the earlier link stops working, as on a resend) and keeps the original
//     expires_at. It does not count against the staff's per-referee send cap.
//   - expireReferenceRequests: an unanswered request past expires_at is marked expired once, and
//     the rescue's staff are told through one applications.referenceRequestExpired event.
//
// Both leave a request alone once it is answered, superseded by a newer link (token_hash NULL),
// or its application is no longer open or its check is finished. Staff sending comes first: only
// rows the send handler issued exist, so only staff-sent requests are ever reminded.
//
// The reminder rides the send path: the same SendEmail call, the same SYSTEM_PRINCIPAL, queued
// inside the transaction with an idempotency key (the request id), so a failed queue rolls the row
// back for the next run and a retry cannot mail twice. The raw token, the referee's name and
// email go nowhere but the email: events, logs and audit carry ids and counts only.

import { withTransaction } from '@adopt-dont-shop/events';
import { NotificationsV1 } from '@adopt-dont-shop/proto';

import type { HandlerDeps } from '../grpc/adapter.js';
import { referenceRequestExpired, referenceRequestReminded } from '../grpc/audit.js';
import type { NotificationsClient } from '../grpc/notifications-client.js';
import { principalToMetadata } from '../grpc/principal.js';
import {
  applicantFirstName,
  REFERENCE_RESPONSE_PATH,
  type SendApplicationRow,
} from '../grpc/reference-request-send-handlers.js';
import { generateReferenceToken, hashReferenceToken } from '../grpc/reference-request-tokens.js';
import type { RescueClient } from '../grpc/rescue-client.js';
import { SYSTEM_PRINCIPAL } from '../grpc/system-principal.js';
import type { ServiceLogger } from '../logger.js';

// Days after sending before the single reminder goes. Half the link's 14-day life, so the
// referee still has a week to answer.
export const REFERENCE_REMINDER_AFTER_DAYS = 7;

// The seeded template (notifications migration 015), asked for by name.
export const REFERENCE_REMINDER_TEMPLATE = 'reference_request_reminder';

// Open, not-yet-decided states, as in application-staff-nudge.ts. Anything else (a draft, a
// decided, withdrawn or adopted application) has no use for a reference.
const OPEN_STATUSES = [
  'submitted',
  'under_review',
  'home_visit_scheduled',
  'home_visit_completed',
] as const;
const FINISHED_CHECK_STATUSES = ['completed', 'failed'] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

export type ReferenceRequestJobOptions = {
  // Max rows handled per batch. Bounds lock and transaction duration.
  batchSize: number;
};

export type ReferenceReminderDeps = {
  rescueClient: RescueClient;
  notificationsClient: NotificationsClient;
  // Origin of the adopter app, no trailing slash needed.
  frontendUrl: string;
  logger: ServiceLogger;
};

export type ReferenceReminderResult = {
  remindedCount: number;
  failedCount: number;
};

export type ReferenceExpiryResult = {
  expiredCount: number;
  // Of those, the ones whose staff were told (open application, unfinished check).
  notifiedCount: number;
};

type DueRow = {
  request_id: string;
  application_id: string;
  reference_id: string;
  rescue_id: string;
  expires_at: Date;
  documents: SendApplicationRow['documents'];
  applicant_name: string | null;
  email: string;
};

// Only the numeric status code is logged: the error text can echo the request.
const grpcCodeOf = (err: unknown): number =>
  typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'number'
    ? err.code
    : -1;

const responseUrl = (frontendUrl: string, token: string): string =>
  `${frontendUrl.replace(/\/+$/, '')}${REFERENCE_RESPONSE_PATH}/${token}`;

const daysLeft = (expiresAt: Date): number =>
  Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / DAY_MS));

type Reminded = 'reminded' | 'skipped';

export async function sendReferenceRequestReminders(
  deps: HandlerDeps,
  reminderDeps: ReferenceReminderDeps,
  opts: ReferenceRequestJobOptions
): Promise<ReferenceReminderResult> {
  const { logger } = reminderDeps;
  const rescueNames = new Map<string, string>();
  // Requests already tried this run, so a failing one is not picked up again by the next batch.
  const tried: string[] = [];
  let remindedCount = 0;
  let failedCount = 0;

  const rescueNameOf = async (rescueId: string): Promise<string> => {
    const known = rescueNames.get(rescueId);
    if (known !== undefined) {
      return known;
    }
    const res = await reminderDeps.rescueClient.getRescue(
      { rescueId },
      principalToMetadata(SYSTEM_PRINCIPAL)
    );
    const name = res.rescue?.name ?? '';
    if (name === '') {
      throw new Error('rescue name unavailable');
    }
    rescueNames.set(rescueId, name);
    return name;
  };

  for (;;) {
    const { rows: candidates } = await deps.pool.query<{ request_id: string }>(
      `SELECT r.request_id
         FROM application_reference_requests r
        WHERE r.responded_at IS NULL
          AND r.token_hash IS NOT NULL
          AND r.reminder_sent_at IS NULL
          AND r.expired_at IS NULL
          AND r.sent_at <= now() - make_interval(days => $1)
          AND r.expires_at > now()
          AND r.request_id <> ALL($2::uuid[])
        ORDER BY r.sent_at
        LIMIT $3`,
      [REFERENCE_REMINDER_AFTER_DAYS, tried, opts.batchSize]
    );

    for (const { request_id: requestId } of candidates) {
      tried.push(requestId);
      try {
        const outcome = await remindOne(requestId);
        if (outcome === 'reminded') {
          remindedCount += 1;
        }
      } catch (err) {
        failedCount += 1;
        logger.error('reference request reminder failed', {
          requestId,
          grpcStatus: grpcCodeOf(err),
        });
      }
    }

    if (candidates.length < opts.batchSize) {
      break;
    }
  }

  return { remindedCount, failedCount };

  async function remindOne(requestId: string): Promise<Reminded> {
    return withTransaction(deps, async ({ client, publish }) => {
      // Re-check every condition under the lock. SKIP LOCKED: a row another replica (or a send
      // or an answer in flight) holds is theirs, and is seen again on a later run if still due.
      const { rows } = await client.query<DueRow>(
        `SELECT r.request_id, r.application_id, r.reference_id, r.expires_at,
                a.rescue_id, a.documents, a.applicant_name, c.email
           FROM application_reference_requests r
           JOIN applications a ON a.application_id = r.application_id
           JOIN application_reference_checks c
             ON c.application_id = r.application_id AND c.reference_id = r.reference_id
          WHERE r.request_id = $1
            AND r.responded_at IS NULL
            AND r.token_hash IS NOT NULL
            AND r.reminder_sent_at IS NULL
            AND r.expired_at IS NULL
            AND r.sent_at <= now() - make_interval(days => $2)
            AND r.expires_at > now()
            AND a.deleted_at IS NULL
            AND a.status::text = ANY($3::text[])
            AND c.status::text <> ALL($4::text[])
            AND btrim(c.email) <> ''
            FOR UPDATE OF r SKIP LOCKED
            FOR SHARE OF a SKIP LOCKED`,
        [requestId, REFERENCE_REMINDER_AFTER_DAYS, OPEN_STATUSES, FINISHED_CHECK_STATUSES]
      );
      const due = rows[0];
      if (due === undefined) {
        return 'skipped';
      }

      const rescueName = await rescueNameOf(due.rescue_id);
      const token = generateReferenceToken();
      await client.query(
        `UPDATE application_reference_requests
            SET token_hash = $2, reminder_sent_at = now()
          WHERE request_id = $1`,
        [requestId, hashReferenceToken(token)]
      );

      await reminderDeps.notificationsClient.sendEmail(
        {
          toEmail: due.email,
          ccEmails: [],
          bccEmails: [],
          metadataJson: '',
          tags: ['reference_request_reminder'],
          templateId: REFERENCE_REMINDER_TEMPLATE,
          templateDataJson: JSON.stringify({
            rescueName,
            applicantFirstName: applicantFirstName(due),
            responseUrl: responseUrl(reminderDeps.frontendUrl, token),
            expiryDays: daysLeft(due.expires_at),
          }),
          type: NotificationsV1.EmailType.EMAIL_TYPE_TRANSACTIONAL,
          priority: NotificationsV1.EmailPriority.EMAIL_PRIORITY_NORMAL,
          idempotencyKey: `reference-reminder.${requestId}`,
        },
        principalToMetadata(SYSTEM_PRINCIPAL)
      );

      publish(
        referenceRequestReminded(requestId, {
          requestId,
          applicationId: due.application_id,
          referenceId: due.reference_id,
          rescueId: due.rescue_id,
        })
      );
      return 'reminded';
    });
  }
}

export async function expireReferenceRequests(
  deps: HandlerDeps,
  opts: ReferenceRequestJobOptions
): Promise<ReferenceExpiryResult> {
  let expiredCount = 0;
  let notifiedCount = 0;

  for (;;) {
    const batch = await withTransaction(deps, async ({ client, publish }) => {
      // Stamp and read in one statement: the row locks an UPDATE takes make a second replica
      // skip these rows, and the stamp makes a repeat run a no-op. The application's state is
      // read in the same statement, so the notify decision matches what was marked.
      const { rows } = await client.query<{
        request_id: string;
        application_id: string;
        reference_id: string;
        rescue_id: string;
        notify: boolean;
      }>(
        `WITH due AS (
           SELECT request_id
             FROM application_reference_requests
            WHERE responded_at IS NULL
              AND token_hash IS NOT NULL
              AND expired_at IS NULL
              AND expires_at <= now()
            ORDER BY expires_at
            LIMIT $1
              FOR UPDATE SKIP LOCKED
         ), marked AS (
           UPDATE application_reference_requests r
              SET expired_at = now()
             FROM due
            WHERE r.request_id = due.request_id
        RETURNING r.request_id, r.application_id, r.reference_id
         )
         SELECT m.request_id, m.application_id, m.reference_id, a.rescue_id,
                (a.deleted_at IS NULL
                 AND a.status::text = ANY($2::text[])
                 AND COALESCE(c.status::text <> ALL($3::text[]), true)) AS notify
           FROM marked m
           JOIN applications a ON a.application_id = m.application_id
      LEFT JOIN application_reference_checks c
             ON c.application_id = m.application_id AND c.reference_id = m.reference_id`,
        [opts.batchSize, OPEN_STATUSES, FINISHED_CHECK_STATUSES]
      );

      for (const row of rows) {
        const details = {
          requestId: row.request_id,
          applicationId: row.application_id,
          referenceId: row.reference_id,
          rescueId: row.rescue_id,
        };
        publish(referenceRequestExpired(row.request_id, details));
        if (row.notify) {
          publish({
            type: 'applications.referenceRequestExpired',
            id: `applications.referenceRequestExpired.${row.request_id}`,
            payload: details,
          });
        }
      }
      return { marked: rows.length, notified: rows.filter(row => row.notify).length };
    });

    expiredCount += batch.marked;
    notifiedCount += batch.notified;
    if (batch.marked < opts.batchSize) {
      break;
    }
  }

  return { expiredCount, notifiedCount };
}
