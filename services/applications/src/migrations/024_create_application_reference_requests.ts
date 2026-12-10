import type { MigrationBuilder } from 'node-pg-migrate';

// Per-table baseline — application_reference_requests (#1936, step 2 of #1754).
//
// One row per emailed reference request: the referee on an application answers once, through a
// token link, with no account. The raw token is never stored: token_hash is its SHA-256 hex, the
// same approach as rescue.invitations (rescue migration 012), so a database read alone yields no
// usable link. token_hash is nullable only because the retention purge clears it from answered
// rows once the "already answered" grace period has passed; the answers themselves stay for as
// long as the application does.
//
// (application_id, reference_id) is a FK to application_reference_checks (CASCADE): both tables
// live in the applications schema, a request always belongs to a tracked referee, and deleting
// the application removes its requests. Answering a request sets that check to completed.
//
// response holds the validated referee answers (ReferenceResponseSchema in lib.validation).
// responded_at and response are set together, never one without the other.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.createTable('application_reference_requests', {
    request_id: { type: 'uuid', primaryKey: true },
    application_id: { type: 'uuid', notNull: true },
    reference_id: { type: 'text', notNull: true },
    token_hash: { type: 'varchar(64)', unique: true },
    sent_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    expires_at: { type: 'timestamptz', notNull: true },
    responded_at: { type: 'timestamptz' },
    response: { type: 'jsonb' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });

  pgm.addConstraint('application_reference_requests', 'application_reference_requests_check_fk', {
    foreignKeys: {
      columns: ['application_id', 'reference_id'],
      references: 'application_reference_checks(application_id, reference_id)',
      onDelete: 'CASCADE',
    },
  });

  pgm.addConstraint(
    'application_reference_requests',
    'application_reference_requests_answered_check',
    { check: '(responded_at IS NULL) = (response IS NULL)' }
  );

  // Backs the per-referee lookup (a resend supersedes the earlier request).
  pgm.createIndex('application_reference_requests', ['application_id', 'reference_id'], {
    name: 'application_reference_requests_reference_idx',
  });
  // Back the retention purge: unanswered rows by expiry, answered rows by answer time.
  pgm.createIndex('application_reference_requests', 'expires_at', {
    where: 'responded_at IS NULL',
    name: 'application_reference_requests_unanswered_expiry_idx',
  });
  pgm.createIndex('application_reference_requests', 'responded_at', {
    where: 'token_hash IS NOT NULL AND responded_at IS NOT NULL',
    name: 'application_reference_requests_answered_token_idx',
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropTable('application_reference_requests');
};
