import type { MigrationBuilder } from 'node-pg-migrate';

// Visit reminders (#1933, step 6 of #1753).
//
// reminder_sent_at is stamped by src/jobs/visit-reminders.ts in the same transaction that stages
// applications.visitReminderDue, so a visit is reminded once. Moving the visit (staff UpdateHomeVisit
// or the adopter's RescheduleVisitBooking) clears it, which re-arms the reminder for the new time.
//
// Nullable and expand-only: existing rows read as "not reminded yet". The partial index covers
// exactly what the job scans: upcoming, still-scheduled, not-yet-reminded visits.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.addColumn('home_visits', { reminder_sent_at: { type: 'timestamptz' } });
  pgm.createIndex('home_visits', 'scheduled_at', {
    name: 'home_visits_reminder_due_idx',
    where: `reminder_sent_at IS NULL AND scheduled_at IS NOT NULL AND status = 'scheduled'`,
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropIndex('home_visits', 'scheduled_at', { name: 'home_visits_reminder_due_idx' });
  pgm.dropColumn('home_visits', 'reminder_sent_at');
};
