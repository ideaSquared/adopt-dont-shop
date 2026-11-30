import type { MigrationBuilder } from 'node-pg-migrate';

// Post-adoption check-ins, step 1 (#1906).
//
// adoption_check_in_settings: one row per rescue. Check-ins are OFF by
// default for every rescue: a rescue with no row behaves as disabled, so
// nothing changes until a rescue opts in.
//
// adoption_check_ins: one due row per (adopted application, offset). Rows
// are created by MarkAdopted, inside the same transaction as the adoption,
// only when the rescue has check-ins enabled. This step only stores the due
// rows; sending and the adopter's response (sent_at, responded_at, mood,
// note) are filled in by later steps.
//
// adopter_id and note are personal data: the GDPR erase hook
// (src/gdpr/erase.ts) deletes the adopter's rows.
// rescue_id, adopter_id and pet_id are cross-schema soft pointers, with no
// DB REFERENCES per the schema-per-service rule; application_id is an
// intra-schema FK.

const DEFAULT_OFFSETS_DAYS = [3, 21, 90];

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.createTable('adoption_check_in_settings', {
    rescue_id: { type: 'uuid', primaryKey: true },
    enabled: { type: 'boolean', notNull: true, default: false },
    offsets_days: {
      type: 'integer[]',
      notNull: true,
      default: pgm.func(`'{${DEFAULT_OFFSETS_DAYS.join(',')}}'::integer[]`),
    },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint(
    'adoption_check_in_settings',
    'adoption_check_in_settings_offsets_count_check',
    { check: 'cardinality(offsets_days) BETWEEN 1 AND 5' }
  );

  pgm.createTable('adoption_check_ins', {
    check_in_id: { type: 'uuid', primaryKey: true },
    application_id: {
      type: 'uuid',
      notNull: true,
      references: 'applications(application_id)',
      onDelete: 'CASCADE',
    },
    adopter_id: { type: 'uuid', notNull: true },
    rescue_id: { type: 'uuid', notNull: true },
    pet_id: { type: 'uuid', notNull: true },
    offset_days: { type: 'integer', notNull: true },
    due_at: { type: 'timestamptz', notNull: true },
    sent_at: { type: 'timestamptz' },
    responded_at: { type: 'timestamptz' },
    mood: { type: 'varchar(32)' },
    note: { type: 'text' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('adoption_check_ins', 'adoption_check_ins_application_offset_unique', {
    unique: ['application_id', 'offset_days'],
  });
  // The sender job (next step) scans for due, unsent rows.
  pgm.createIndex('adoption_check_ins', 'due_at', {
    name: 'adoption_check_ins_due_unsent_idx',
    where: 'sent_at IS NULL',
  });
  // GDPR erase looks rows up by adopter.
  pgm.createIndex('adoption_check_ins', 'adopter_id', {
    name: 'adoption_check_ins_adopter_id_idx',
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropTable('adoption_check_ins');
  pgm.dropTable('adoption_check_in_settings');
};
