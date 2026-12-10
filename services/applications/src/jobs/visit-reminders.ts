// Visit reminders (#1933, step 6 of #1753).
//
// A visit that is still scheduled and starts within the next REMINDER_LEAD_HOURS gets one
// applications.visitReminderDue event, which service.notifications turns into an in-app
// notification and an email for the adopter and the checker. Each batch stamps reminder_sent_at
// (migration 026) in the same transaction as the publish, so a visit is reminded once whichever
// replica runs the tick; the scheduler's claimRun already limits the job to one replica per tick,
// and the UPDATE's row locks are defence in depth. Moving a visit clears the stamp, so the new
// time is reminded again.
//
// Cancelled, in-progress and completed visits are excluded by status, and visits of a withdrawn
// or rejected application are excluded because that adopter can no longer attend. A visit booked
// less than a day ahead is reminded on the next tick, since it is already inside the window.
//
// The event carries the video link (the email must show it) and ids only otherwise: the home
// address is never on it, and the recipients' emails and names are resolved by notifications.

import { withTransaction } from '@adopt-dont-shop/events';

import type { HandlerDeps } from '../grpc/adapter.js';

export const REMINDER_LEAD_HOURS = 24;

export type VisitRemindersOptions = {
  // Max rows reminded per transaction. Bounds lock/transaction duration.
  batchSize: number;
};

export type VisitRemindersResult = {
  remindedCount: number;
};

type RemindedRow = {
  visit_id: string;
  application_id: string;
  rescue_id: string;
  user_id: string;
  assigned_staff: string | null;
  visit_type: string;
  mode: string;
  video_link: string | null;
  scheduled_at: Date;
};

export async function sendVisitReminders(
  deps: HandlerDeps,
  opts: VisitRemindersOptions
): Promise<VisitRemindersResult> {
  let remindedCount = 0;

  for (;;) {
    const batch = await withTransaction(deps, async ({ client, publish }) => {
      // SKIP LOCKED: a concurrent run takes other rows instead of waiting and re-reading them.
      const { rows } = await client.query<RemindedRow>(
        `UPDATE home_visits v
            SET reminder_sent_at = now()
           FROM applications a
          WHERE a.application_id = v.application_id
            AND v.visit_id IN (
                  SELECT hv.visit_id
                    FROM home_visits hv
                    JOIN applications ha ON ha.application_id = hv.application_id
                   WHERE hv.reminder_sent_at IS NULL
                     AND hv.status = 'scheduled'
                     AND hv.scheduled_at > now()
                     AND hv.scheduled_at <= now() + ($1 || ' hours')::interval
                     AND ha.deleted_at IS NULL
                     AND ha.status NOT IN ('rejected', 'withdrawn')
                   ORDER BY hv.scheduled_at
                   LIMIT $2
                   FOR UPDATE OF hv SKIP LOCKED
                )
        RETURNING v.visit_id, v.application_id, a.rescue_id, a.user_id, v.assigned_staff,
                  v.visit_type, v.mode, v.video_link, v.scheduled_at`,
        [REMINDER_LEAD_HOURS, opts.batchSize]
      );

      for (const row of rows) {
        const scheduledAt = row.scheduled_at.toISOString();
        publish({
          type: 'applications.visitReminderDue',
          // The time is in the id so a moved visit's fresh reminder is not mistaken for a redelivery.
          id: `applications.visitReminderDue.${row.visit_id}.${row.scheduled_at.getTime()}`,
          payload: {
            visitId: row.visit_id,
            applicationId: row.application_id,
            adopterId: row.user_id,
            rescueId: row.rescue_id,
            checkerUserId: row.assigned_staff,
            visitType: row.visit_type,
            mode: row.mode,
            videoLink: row.video_link,
            scheduledAt,
          },
        });
      }

      return rows.length;
    });

    remindedCount += batch;
    if (batch < opts.batchSize) {
      break;
    }
  }

  return { remindedCount };
}
