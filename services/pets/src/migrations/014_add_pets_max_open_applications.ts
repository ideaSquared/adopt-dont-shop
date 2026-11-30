import type { MigrationBuilder } from 'node-pg-migrate';

// Per-pet cap on open applications. NULL means no cap, which is the behaviour
// every existing pet already has, so no backfill is needed. This step only
// stores the cap; service.applications enforces it in a later step.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.addColumn('pets', {
    max_open_applications: { type: 'integer', notNull: false },
  });
  pgm.addConstraint('pets', 'pets_max_open_applications_check', {
    check: 'max_open_applications IS NULL OR max_open_applications > 0',
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropConstraint('pets', 'pets_max_open_applications_check');
  pgm.dropColumn('pets', 'max_open_applications');
};
