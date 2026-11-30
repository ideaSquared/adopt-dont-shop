// Retention purge for declined foster and volunteer applications (#1920):
// a declined application is deleted 12 months after the decision, since the
// answers are personal data with no further use once the applicant was turned
// down.
//
// Deletes in bounded batches, each its own withTransaction commit, so a large
// backlog never holds one long transaction. Publishes one rescue.actionTaken
// summary (counts only) per run, and only when rows were deleted. The delete is
// idempotent, so replicas running the job at the same time are harmless.

import { randomUUID } from 'node:crypto';

import { withTransaction } from '@adopt-dont-shop/events';

import { rescueActionTaken } from '../grpc/audit.js';
import type { HandlerDeps } from '../grpc/handlers.js';

export const DECLINED_RETENTION_MONTHS = 12;

export type RecruitmentRetentionOptions = {
  // Max rows deleted per transaction. Bounds lock/transaction duration.
  batchSize: number;
};

export async function purgeDeclinedRecruitmentApplications(
  deps: HandlerDeps,
  opts: RecruitmentRetentionOptions
): Promise<{ deletedCount: number }> {
  const runId = randomUUID();
  let deletedCount = 0;

  for (;;) {
    const batchDeleted = await withTransaction(deps, async ({ client, publish }) => {
      const { rows } = await client.query<{ application_id: string }>(
        `DELETE FROM rescue.recruitment_applications
          WHERE application_id IN (
            SELECT application_id FROM rescue.recruitment_applications
             WHERE status = 'declined'
               AND decided_at < now() - make_interval(months => $2)
             ORDER BY decided_at
             LIMIT $1
          )
          RETURNING application_id`,
        [opts.batchSize, DECLINED_RETENTION_MONTHS]
      );
      deletedCount += rows.length;

      // The summary rides on the final batch's commit.
      if (rows.length < opts.batchSize && deletedCount > 0) {
        publish(
          rescueActionTaken(runId, {
            aggregateType: 'recruitment_retention_run',
            aggregateId: runId,
            action: 'retention_purge',
            details: { runId, deletedCount, retentionMonths: DECLINED_RETENTION_MONTHS },
          })
        );
      }
      return rows.length;
    });

    if (batchDeleted < opts.batchSize) {
      return { deletedCount };
    }
  }
}
