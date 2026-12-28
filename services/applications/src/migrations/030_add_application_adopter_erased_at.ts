import type { MigrationBuilder } from 'node-pg-migrate';

// Marks an application whose adopter has been erased (#1937, the referee part of #2500).
//
// The application row outlives a GDPR erasure as the rescue's operational record, so nothing on it
// said that the adopter had been erased. src/gdpr/erase.ts stamps this column in the transaction
// that clears the personal data. While it is set, no reference request or reminder email is sent
// for the application, and neither a saved answer nor the projector can put the referee's details
// back.
//
// Nullable and expand-only. Applications of adopters erased before this migration keep NULL.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.addColumn('applications', { adopter_erased_at: { type: 'timestamptz' } });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropColumn('applications', 'adopter_erased_at');
};
