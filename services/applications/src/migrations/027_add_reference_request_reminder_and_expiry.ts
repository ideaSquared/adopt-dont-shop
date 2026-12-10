import type { MigrationBuilder } from 'node-pg-migrate';

// Reminder and expiry bookkeeping for reference requests (#1938, step 4 of #1754).
//
// reminder_sent_at and expired_at are the job's idempotency stamps (src/jobs/reference-request-
// reminders.ts): a request is reminded once and marked expired once, because each job only picks
// rows where its stamp is still NULL and sets it in the same transaction as the work. Nullable,
// expand-only: existing rows read as never reminded and not yet marked.
//
// The partial indexes back the two scans, so they stay cheap as answered rows pile up.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.addColumns('application_reference_requests', {
    reminder_sent_at: { type: 'timestamptz' },
    expired_at: { type: 'timestamptz' },
  });

  pgm.createIndex('application_reference_requests', 'sent_at', {
    where: 'responded_at IS NULL AND token_hash IS NOT NULL AND reminder_sent_at IS NULL',
    name: 'application_reference_requests_reminder_due_idx',
  });
  pgm.createIndex('application_reference_requests', 'expires_at', {
    where: 'responded_at IS NULL AND token_hash IS NOT NULL AND expired_at IS NULL',
    name: 'application_reference_requests_expiry_due_idx',
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropIndex('application_reference_requests', 'expires_at', {
    name: 'application_reference_requests_expiry_due_idx',
  });
  pgm.dropIndex('application_reference_requests', 'sent_at', {
    name: 'application_reference_requests_reminder_due_idx',
  });
  pgm.dropColumns('application_reference_requests', ['reminder_sent_at', 'expired_at']);
};
