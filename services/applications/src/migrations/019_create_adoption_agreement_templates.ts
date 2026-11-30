import type { MigrationBuilder } from 'node-pg-migrate';

// Adoption agreement templates (issue #1951, step 1 of #1758).
//
// One template per rescue; every edit inserts a new, immutable version row.
// A later signature will reference an exact version id, so a version's text
// must never change: a trigger rejects UPDATE and DELETE on the versions
// table, the same tamper-resistance pattern as application_events (001) but
// with NO escape hatch, because a signed agreement must always be able to
// show the exact text it was signed against.
//
// The body is rescue-authored plain text (blank-line paragraphs, `#` heading
// lines, `{{merge_fields}}`), never HTML. The CHECK constraint is a backstop
// to the handler's validation.
//
// rescue_agreement_settings holds the per-rescue on/off flag. A rescue with no
// row is off; `enabled` defaults to false so an upsert that omits it is off too.
//
// rescue_id / created_by / updated_by are cross-schema soft pointers
// (rescue.rescues / auth.users): no DB REFERENCES per the schema-per-service rule.

const MAX_BODY_CHARS = 20000;
const MAX_TITLE_CHARS = 200;

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.createTable('adoption_agreement_templates', {
    template_id: { type: 'uuid', primaryKey: true },
    rescue_id: { type: 'uuid', notNull: true, unique: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });

  pgm.createTable('adoption_agreement_template_versions', {
    version_id: { type: 'uuid', primaryKey: true },
    template_id: {
      type: 'uuid',
      notNull: true,
      references: 'adoption_agreement_templates',
    },
    version_number: { type: 'integer', notNull: true },
    title: { type: 'text', notNull: true },
    body: { type: 'text', notNull: true },
    // Lower-case hex SHA-256 of `body` (UTF-8), computed by the handler.
    body_sha256: { type: 'char(64)', notNull: true },
    created_by: { type: 'uuid', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint(
    'adoption_agreement_template_versions',
    'adoption_agreement_template_versions_number_unique',
    { unique: ['template_id', 'version_number'] }
  );
  pgm.addConstraint(
    'adoption_agreement_template_versions',
    'adoption_agreement_template_versions_check',
    {
      check: `version_number >= 1
        AND char_length(title) BETWEEN 1 AND ${MAX_TITLE_CHARS}
        AND char_length(body) BETWEEN 1 AND ${MAX_BODY_CHARS}
        AND body_sha256 ~ '^[0-9a-f]{64}$'`,
    }
  );

  pgm.sql(`
    CREATE OR REPLACE FUNCTION adoption_agreement_template_versions_reject_mutation() RETURNS TRIGGER AS $$
    BEGIN
      RAISE EXCEPTION 'adoption_agreement_template_versions is append-only; UPDATE/DELETE rejected';
    END;
    $$ LANGUAGE plpgsql;
  `);
  pgm.sql(`
    CREATE TRIGGER adoption_agreement_template_versions_immutable
    BEFORE UPDATE OR DELETE ON adoption_agreement_template_versions
    FOR EACH ROW
    EXECUTE FUNCTION adoption_agreement_template_versions_reject_mutation();
  `);

  pgm.createTable('rescue_agreement_settings', {
    rescue_id: { type: 'uuid', primaryKey: true },
    enabled: { type: 'boolean', notNull: true, default: false },
    updated_by: { type: 'uuid' },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropTable('rescue_agreement_settings');
  pgm.sql(
    'DROP TRIGGER IF EXISTS adoption_agreement_template_versions_immutable ON adoption_agreement_template_versions;'
  );
  pgm.dropTable('adoption_agreement_template_versions');
  pgm.sql('DROP FUNCTION IF EXISTS adoption_agreement_template_versions_reject_mutation();');
  pgm.dropTable('adoption_agreement_templates');
};
