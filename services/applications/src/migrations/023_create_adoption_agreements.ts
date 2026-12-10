import type { MigrationBuilder } from 'node-pg-migrate';

// Signed adoption agreements (issue #1952, step 2 of #1758).
//
// One row per application: the adopter's typed-name signature plus the immutable PDF record,
// stored as bytea so the signature row, the PDF and the audit event commit atomically. The
// template version columns pin exactly which text was signed (migration 020 versions are
// immutable). `pdf_sha256` is the SHA-256 of the stored bytes.
//
// application_id is UNIQUE: a second signature for the same application is a unique violation,
// which is also what makes two concurrent sign requests produce exactly one row.
//
// Append-only: a trigger rejects UPDATE and DELETE, with the same session-setting escape hatch as
// application_events (001). The hatch exists only for the GDPR retention/erasure task (#1954);
// no handler sets it. Rows carry the typed name (personal data), so that task owns their end of life.
//
// rescue_id / signer_user_id are cross-schema soft pointers: no DB REFERENCES.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.createTable('adoption_agreements', {
    agreement_id: { type: 'uuid', primaryKey: true },
    application_id: { type: 'uuid', notNull: true, unique: true, references: 'applications' },
    rescue_id: { type: 'uuid', notNull: true },
    signer_user_id: { type: 'uuid', notNull: true },
    typed_name: { type: 'text', notNull: true },
    signed_at: { type: 'timestamptz', notNull: true },
    template_version_id: {
      type: 'uuid',
      notNull: true,
      references: 'adoption_agreement_template_versions',
    },
    template_version_number: { type: 'integer', notNull: true },
    template_body_sha256: { type: 'char(64)', notNull: true },
    pdf: { type: 'bytea', notNull: true },
    pdf_sha256: { type: 'char(64)', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('adoption_agreements', 'adoption_agreements_check', {
    check: `char_length(btrim(typed_name)) >= 2
      AND template_version_number >= 1
      AND template_body_sha256 ~ '^[0-9a-f]{64}$'
      AND pdf_sha256 ~ '^[0-9a-f]{64}$'
      AND octet_length(pdf) > 0`,
  });
  pgm.createIndex('adoption_agreements', 'rescue_id');

  pgm.sql(`
    CREATE OR REPLACE FUNCTION adoption_agreements_reject_mutation() RETURNS TRIGGER AS $$
    BEGIN
      IF current_setting('applications.allow_agreement_mutation', true) = 'on' THEN
        RETURN COALESCE(NEW, OLD);
      END IF;
      RAISE EXCEPTION 'adoption_agreements is append-only; UPDATE/DELETE rejected';
    END;
    $$ LANGUAGE plpgsql;
  `);
  pgm.sql(`
    CREATE TRIGGER adoption_agreements_immutable
    BEFORE UPDATE OR DELETE ON adoption_agreements
    FOR EACH ROW
    EXECUTE FUNCTION adoption_agreements_reject_mutation();
  `);
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql('DROP TRIGGER IF EXISTS adoption_agreements_immutable ON adoption_agreements;');
  pgm.dropTable('adoption_agreements');
  pgm.sql('DROP FUNCTION IF EXISTS adoption_agreements_reject_mutation();');
};
