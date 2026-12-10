import type { MigrationBuilder } from 'node-pg-migrate';

// Foster profile and availability (#1923, step 4 of #1761).
//
// One row per (rescue, foster): created when staff approve a foster
// application (DecideRecruitmentApplication), never by the foster, so only
// approved fosters have a profile. user_id is a cross-schema pointer to
// auth.users (no FK, enforced application-side). The row is personal data
// (free-text notes, a person's availability) and is deleted by the GDPR erase.
//
// Matching v1 reads status, capacity, species, sizes and the date window.
// `contactable` is the foster's opt-out from placement broadcasts.

const STATUS_VALUES = ['available', 'paused'];

const inList = (values: string[]): string => values.map(v => `'${v}'`).join(', ');

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.createTable('foster_profiles', {
    rescue_id: {
      type: 'uuid',
      notNull: true,
      references: 'rescues(rescue_id)',
      onDelete: 'CASCADE',
    },
    user_id: { type: 'uuid', notNull: true },
    status: { type: 'varchar(16)', notNull: true, default: 'paused' },
    capacity: { type: 'integer', notNull: true, default: 0 },
    species: { type: 'text[]', notNull: true, default: pgm.func("'{}'") },
    sizes: { type: 'text[]', notNull: true, default: pgm.func("'{}'") },
    available_from: { type: 'date' },
    available_until: { type: 'date' },
    notes: { type: 'varchar(500)' },
    contactable: { type: 'boolean', notNull: true, default: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });

  pgm.addConstraint('foster_profiles', 'foster_profiles_pkey', {
    primaryKey: ['rescue_id', 'user_id'],
  });
  pgm.addConstraint('foster_profiles', 'foster_profiles_status_check', {
    check: `status IN (${inList(STATUS_VALUES)})`,
  });
  pgm.addConstraint('foster_profiles', 'foster_profiles_capacity_check', {
    check: 'capacity BETWEEN 0 AND 100',
  });
  pgm.addConstraint('foster_profiles', 'foster_profiles_window_check', {
    check: 'available_until IS NULL OR available_from IS NULL OR available_until >= available_from',
  });

  // Serves the GDPR erase and the foster's own lookups.
  pgm.createIndex('foster_profiles', 'user_id', { name: 'foster_profiles_user_id_idx' });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropTable('foster_profiles');
};
