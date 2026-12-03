// Post-adoption check-ins, step 2 (#1907): send each due check-in once.
//
// MarkAdopted writes one adoption_check_ins row per configured offset
// (migration 018). This job finds the rows whose due_at has passed, stamps
// sent_at and publishes one applications.checkInDue event per row, all in one
// withTransaction, so the event exists only if the stamp commits.
// service.notifications turns the event into the adopter's in-app
// notification and email (respecting their preferences).
//
// Same due-row shape as application-staff-nudge.ts. The scheduler's claimRun
// already limits a tick to one replica; the SKIP LOCKED claim and the outer
// `sent_at IS NULL` re-check below make a row impossible to send twice even
// when two replicas run the job at the same moment.
//
// Erased adopters have no rows (the GDPR erase hook deletes them), so they are
// never selected. Only rows whose application is still adopted and not
// deleted are sent.

import { withTransaction } from '@adopt-dont-shop/events';

import type { HandlerDeps } from '../grpc/adapter.js';

export type AdoptionCheckInDispatchOptions = {
  // Max rows sent per transaction. Bounds lock/transaction duration.
  batchSize: number;
};

export type AdoptionCheckInDispatchResult = {
  sentCount: number;
};

type DueRow = {
  check_in_id: string;
  application_id: string;
  adopter_id: string;
  rescue_id: string;
  pet_id: string;
  offset_days: number;
  due_at: string | Date;
};

export async function dispatchDueAdoptionCheckIns(
  deps: HandlerDeps,
  opts: AdoptionCheckInDispatchOptions
): Promise<AdoptionCheckInDispatchResult> {
  let sentCount = 0;

  for (;;) {
    const batchSent = await withTransaction(deps, async ({ client, publish }) => {
      // FOR UPDATE SKIP LOCKED: a second replica skips rows the first has
      // claimed instead of waiting on them. The outer `sent_at IS NULL` is
      // re-checked against the latest row version, so a row stamped by a
      // transaction that committed in between is never stamped again.
      const { rows } = await client.query<DueRow>(
        `UPDATE adoption_check_ins
            SET sent_at = now()
          WHERE sent_at IS NULL
            AND check_in_id IN (
                  SELECT c.check_in_id
                    FROM adoption_check_ins c
                    JOIN applications a ON a.application_id = c.application_id
                   WHERE c.sent_at IS NULL
                     AND c.due_at <= now()
                     AND a.status = 'adopted'
                     AND a.deleted_at IS NULL
                   ORDER BY c.due_at
                   LIMIT $1
                   FOR UPDATE OF c SKIP LOCKED
                )
          RETURNING check_in_id, application_id, adopter_id, rescue_id, pet_id,
                    offset_days, due_at`,
        [opts.batchSize]
      );

      for (const row of rows) {
        publish({
          type: 'applications.checkInDue',
          id: `applications.checkInDue.${row.check_in_id}`,
          payload: {
            checkInId: row.check_in_id,
            applicationId: row.application_id,
            adopterId: row.adopter_id,
            rescueId: row.rescue_id,
            petId: row.pet_id,
            offsetDays: row.offset_days,
            dueAt: new Date(row.due_at).toISOString(),
          },
        });
      }

      return rows.length;
    });

    sentCount += batchSent;
    if (batchSent < opts.batchSize) {
      break;
    }
  }

  return { sentCount };
}
