import type { MigrationBuilder } from 'node-pg-migrate';

// A notification type for placement request broadcasts (#1925).
//
// notification_type is a real Postgres ENUM (001), so the value is added with ALTER TYPE. The type
// name is unqualified so it resolves through the runner's search_path, which also lets test
// databases with a randomised schema name migrate. ADD VALUE is allowed inside a transaction on
// Postgres 12+ (auth migration 042 does the same); nothing here uses the new value, so the "not
// usable until commit" restriction does not bite and the runner's default transaction stays.
// IF NOT EXISTS makes a replay a no-op.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(`ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'foster_request'`);
};

export const down = async (): Promise<void> => {
  // Postgres cannot drop an enum value. It stays as inert reference data; rows that use it would
  // have to be deleted first to remove it, and a down migration must not delete user data.
};
