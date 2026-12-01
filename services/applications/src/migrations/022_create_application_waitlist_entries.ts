import type { MigrationBuilder } from 'node-pg-migrate';

// Per-table baseline — application_waitlist_entries (#1916, part of #1760).
//
// When a pet has a cap on open applications (pets.max_open_applications) and
// is at it, adopters can queue, first come first served. One row per adopter
// per visit to the queue: waiting -> invited -> converted, or left / expired.
//
// pet_id, rescue_id and user_id are cross-schema soft pointers (no REFERENCES,
// schema-per-service rule); the handlers validate the pet through service.pets.
// rescue_id is denormalised from the pet at join time so the audit trail and
// staff reads need no second lookup.
//
// Status is varchar + CHECK, not a Postgres ENUM; the value list is mirrored
// in the handlers. The partial unique index allows at most one active (waiting
// or invited) entry per adopter per pet while keeping the history of left,
// expired and converted rows.

const STATUS_VALUES = ['waiting', 'invited', 'converted', 'left', 'expired'];

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.createTable('application_waitlist_entries', {
    entry_id: { type: 'uuid', primaryKey: true },
    pet_id: { type: 'uuid', notNull: true },
    rescue_id: { type: 'uuid', notNull: true },
    user_id: { type: 'uuid', notNull: true },
    status: { type: 'varchar(16)', notNull: true, default: 'waiting' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    invited_at: { type: 'timestamptz' },
    invite_expires_at: { type: 'timestamptz' },
  });

  pgm.addConstraint('application_waitlist_entries', 'application_waitlist_entries_status_check', {
    check: `status IN (${STATUS_VALUES.map(v => `'${v}'`).join(', ')})`,
  });

  pgm.createIndex('application_waitlist_entries', ['pet_id', 'user_id'], {
    unique: true,
    where: `status IN ('waiting', 'invited')`,
    name: 'application_waitlist_entries_active_pet_user_unique',
  });
  // Backs the per-pet queue order and the active-entry counts.
  pgm.createIndex('application_waitlist_entries', ['pet_id', 'status', 'created_at'], {
    name: 'application_waitlist_entries_pet_status_created_idx',
  });
  // Backs GDPR erasure by user.
  pgm.createIndex('application_waitlist_entries', 'user_id', {
    name: 'application_waitlist_entries_user_idx',
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropTable('application_waitlist_entries');
};
