import type { MigrationBuilder } from 'node-pg-migrate';

// Optional UK county on the user account, saved by the client profile form
// next to the existing city / postal_code columns. Nullable, no default:
// existing rows stay NULL.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(`ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS county text`);
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(`ALTER TABLE auth.users DROP COLUMN IF EXISTS county`);
};
