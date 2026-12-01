import type { MigrationBuilder } from 'node-pg-migrate';

// Per-table baseline — application_landlord_consents (#1935, step 1 of #1754).
//
// One advisory row per application recording where the adopter's landlord
// pet-consent stands: not_requested -> letter_generated -> consent_uploaded
// -> verified. It never gates submission or approval; it is only a status
// the staff can see. Plain non-aggregate data, so a table + raw-SQL handler
// (not a domain command), like application_reference_checks.
//
// The consent document is personal data and stays in application_documents
// (uploaded through the AV-scanned gateway route). document_id is a SOFT
// pointer to that row — no REFERENCES, because application_documents rows
// are soft-deleted and hard-deleted by GDPR erasure — and the handler
// enforces application-side that it belongs to the same application.
//
// application_id is an intra-schema FK (CASCADE): both tables live in the
// applications schema. Status is varchar + CHECK, not a Postgres ENUM; the
// value list is mirrored in the handler.

const STATUS_VALUES = ['not_requested', 'letter_generated', 'consent_uploaded', 'verified'];

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.createTable('application_landlord_consents', {
    application_id: {
      type: 'uuid',
      primaryKey: true,
      references: 'applications(application_id)',
      onDelete: 'CASCADE',
    },
    status: { type: 'varchar(32)', notNull: true, default: 'not_requested' },
    document_id: { type: 'uuid' },
    verified_at: { type: 'timestamptz' },
    verified_by: { type: 'uuid' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });

  pgm.addConstraint('application_landlord_consents', 'application_landlord_consents_status_check', {
    check: `status IN (${STATUS_VALUES.map(v => `'${v}'`).join(', ')})`,
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropTable('application_landlord_consents');
};
