// Signed adoption agreement retention purge (#1954).
//
// Owner decision: a signed agreement is kept through erasure requests (UK GDPR Art 17(3)(e),
// legal claims) for AGREEMENT_RETENTION_YEARS after the application was approved, then removed.
// This job is the "then removed". The PDF is stored as bytea on the same row (migration 023),
// so deleting the row removes the bytes too; there is no object in packages/storage to chase.
//
// adoption_agreements is append-only. The trigger honours one escape hatch, the
// `applications.allow_agreement_mutation` setting, and this job (with the demo purge) is its
// sanctioned user. SET LOCAL scopes it to the batch's transaction, and it is switched back off
// straight after the DELETE so nothing else in the transaction can mutate agreements.
//
// The clock starts at the application's approval: the occurred_at of its latest 'approved'
// event. actioned_at is NOT used: it holds the adoption time once an application is adopted, so it
// would keep agreements longer than decided. SignAgreement requires
// an approved application with an 'approved' event, and erasure only scrubs event payloads, so an
// agreement always has one. The COALESCE to signed_at is defensive only (a row whose events were
// removed, e.g. by a demo purge of the events alone) so such a row is never kept forever.
//
// Bounded batches, each its own withTransaction commit. Each batch stages its own
// applications.actionTaken event (counts only, no names or people) in the same transaction, so the
// audit trail matches what was committed even if a later batch fails. A batch that deleted
// nothing publishes nothing.

import { randomUUID } from 'node:crypto';

import { withTransaction } from '@adopt-dont-shop/events';

import type { HandlerDeps } from '../grpc/adapter.js';
import { agreementRetentionPurged } from '../grpc/audit.js';

// Matches the adopter-rescue contract row in docs/GDPR-ROPA.md (6 years post-decision).
export const AGREEMENT_RETENTION_YEARS = 6;

export type AgreementRetentionOptions = {
  // Max rows deleted per transaction. Bounds lock/transaction duration.
  batchSize: number;
};

export type AgreementRetentionResult = {
  deletedCount: number;
};

export async function purgeExpiredAgreements(
  deps: HandlerDeps,
  opts: AgreementRetentionOptions
): Promise<AgreementRetentionResult> {
  const runId = randomUUID();
  let deletedCount = 0;
  let batchNumber = 0;

  for (;;) {
    const batchDeleted = await withTransaction(deps, async ({ client, publish }) => {
      await client.query(`SET LOCAL applications.allow_agreement_mutation = 'on'`);
      const { rows } = await client.query<{ agreement_id: string }>(
        `DELETE FROM adoption_agreements
          WHERE agreement_id IN (
            SELECT g.agreement_id
              FROM adoption_agreements g
              JOIN applications a ON a.application_id = g.application_id
             WHERE COALESCE(
                     (SELECT max(e.occurred_at) FROM application_events e
                       WHERE e.aggregate_id = g.application_id AND e.event_type = 'approved'),
                     g.signed_at
                   ) < now() - make_interval(years => $2)
             ORDER BY g.signed_at
             LIMIT $1
          )
          RETURNING agreement_id`,
        [opts.batchSize, AGREEMENT_RETENTION_YEARS]
      );
      await client.query(`SET LOCAL applications.allow_agreement_mutation = 'off'`);

      batchNumber += 1;
      deletedCount += rows.length;
      if (rows.length > 0) {
        publish(agreementRetentionPurged(runId, batchNumber, rows.length));
      }
      return rows.length;
    });

    if (batchDeleted < opts.batchSize) {
      break;
    }
  }

  return { deletedCount };
}
