import type { MigrationBuilder } from 'node-pg-migrate';

// Why a pet was deleted. Delete is soft (deleted_at), so the reason the rescue
// gives in the delete dialog is kept on the row for staff and admins to read
// later. Free text and optional: NULL means no reason was given, which is
// what every pet deleted before this column existed has, so no backfill.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.addColumn('pets', {
    deletion_reason: { type: 'text', notNull: false },
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropColumn('pets', 'deletion_reason');
};
