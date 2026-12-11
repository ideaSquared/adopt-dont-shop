// Reference request retention purge (#1936).
//
// A reference request carries a bearer token and, once answered, the referee's answers. Two
// rules keep the table from growing a pile of dead credentials while honouring the approved
// decision that answers are kept only as long as the application is kept:
//
//   - an UNANSWERED request is deleted once it has been expired for EXPIRED_REQUEST_RETENTION_DAYS
//     (nothing in it is worth keeping, and the reminder/expiry job reads it well before then);
//   - an ANSWERED request keeps its answers, but its token hash is cleared once
//     ANSWERED_TOKEN_RETENTION_DAYS have passed since the answer. Until then a replay reads as
//     "already used"; afterwards the token is simply unknown.
//
// Works in bounded batches, each its own withTransaction commit, and publishes one
// applications.actionTaken summary event per run, only when something changed.

import { randomUUID } from 'node:crypto';

import { withTransaction } from '@adopt-dont-shop/events';

import type { HandlerDeps } from '../grpc/adapter.js';
import { referenceRequestRetentionPurged } from '../grpc/audit.js';

export const EXPIRED_REQUEST_RETENTION_DAYS = 30;
export const ANSWERED_TOKEN_RETENTION_DAYS = 30;

export type ReferenceRequestRetentionOptions = {
  // Max rows touched per statement per transaction. Bounds lock/transaction duration.
  batchSize: number;
};

export type ReferenceRequestRetentionResult = {
  deletedCount: number;
  clearedCount: number;
};

export async function purgeReferenceRequests(
  deps: HandlerDeps,
  opts: ReferenceRequestRetentionOptions
): Promise<ReferenceRequestRetentionResult> {
  const runId = randomUUID();
  let deletedCount = 0;
  let clearedCount = 0;

  for (;;) {
    const batch = await withTransaction(deps, async ({ client, publish }) => {
      const { rows: deleted } = await client.query<{ request_id: string }>(
        `DELETE FROM application_reference_requests
          WHERE request_id IN (
            SELECT request_id FROM application_reference_requests
             WHERE responded_at IS NULL
               AND expires_at < now() - make_interval(days => $2)
             ORDER BY expires_at
             LIMIT $1
          )
          RETURNING request_id`,
        [opts.batchSize, EXPIRED_REQUEST_RETENTION_DAYS]
      );
      const { rows: cleared } = await client.query<{ request_id: string }>(
        `UPDATE application_reference_requests
            SET token_hash = NULL, reminder_token_hashes = NULL
          WHERE request_id IN (
            SELECT request_id FROM application_reference_requests
             WHERE (token_hash IS NOT NULL OR reminder_token_hashes IS NOT NULL)
               AND responded_at IS NOT NULL
               AND responded_at < now() - make_interval(days => $2)
             ORDER BY responded_at
             LIMIT $1
          )
          RETURNING request_id`,
        [opts.batchSize, ANSWERED_TOKEN_RETENTION_DAYS]
      );
      deletedCount += deleted.length;
      clearedCount += cleared.length;
      const isLastBatch = deleted.length < opts.batchSize && cleared.length < opts.batchSize;

      // Attach the summary to the final batch's commit: a run that changed nothing publishes
      // nothing.
      if (isLastBatch && deletedCount + clearedCount > 0) {
        publish(referenceRequestRetentionPurged(runId, { deletedCount, clearedCount }));
      }
      return isLastBatch;
    });

    if (batch) {
      break;
    }
  }

  return { deletedCount, clearedCount };
}
