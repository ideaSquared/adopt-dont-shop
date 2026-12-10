import type { MigrationBuilder } from 'node-pg-migrate';

// Rescue availability slots and adopter self-booking (#1930, step 3 of #1753).
//
// visit_slots holds the times a rescue offers for a meet-and-greet or a home check. Capacity is
// exactly one: a slot is taken when an open home_visits row points at it.
//
// home_visits gains two additive columns:
//   - slot_id: the slot the visit was booked into (NULL for visits staff scheduled by hand).
//   - reschedule_count: how many times the adopter moved the booking.
//   - adopter_cancelled: the adopter, not staff, cancelled it. Together with reschedule_count over
//     all of an application's visits this is the adopter's change count, which the service caps at
//     two per application so a cancel-and-rebook cannot reset it.
//
// Deleting a slot (only possible while no open visit holds it) clears slot_id on any cancelled
// visit that once held it, so history survives.
//
// A partial UNIQUE index on home_visits(slot_id), ignoring cancelled visits, is what makes a
// double booking impossible: two concurrent bookings of one slot cannot both insert, whatever the
// application code does. A cancelled visit drops out of the index (the status-propagation trigger
// from migration 006 flips status to 'cancelled'), so cancelling, by the adopter or by staff,
// frees the slot with no extra write.
//
// rescue_id / checker_user_id / created_by are cross-schema soft pointers: no DB REFERENCES.
// Constrained value sets use varchar + CHECK, matching migration 019.

const VISIT_TYPES = ['home_check', 'meet_and_greet'];
const MODES = ['in_person', 'video'];

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.createTable('visit_slots', {
    slot_id: { type: 'uuid', primaryKey: true },
    rescue_id: { type: 'uuid', notNull: true },
    starts_at: { type: 'timestamptz', notNull: true },
    duration_minutes: { type: 'integer', notNull: true },
    visit_type: { type: 'varchar(32)', notNull: true },
    mode: { type: 'varchar(16)', notNull: true },
    video_link: { type: 'varchar(2048)' },
    checker_user_id: { type: 'uuid' },
    created_by: { type: 'uuid', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('visit_slots', 'visit_slots_visit_type_check', {
    check: `visit_type IN (${VISIT_TYPES.map(v => `'${v}'`).join(', ')})`,
  });
  pgm.addConstraint('visit_slots', 'visit_slots_mode_check', {
    check: `mode IN (${MODES.map(v => `'${v}'`).join(', ')})`,
  });
  pgm.addConstraint('visit_slots', 'visit_slots_video_link_mode_check', {
    check: `video_link IS NULL OR mode = 'video'`,
  });
  pgm.addConstraint('visit_slots', 'visit_slots_duration_check', {
    check: 'duration_minutes BETWEEN 15 AND 240',
  });
  pgm.createIndex('visit_slots', ['rescue_id', 'starts_at'], {
    name: 'visit_slots_rescue_id_starts_at_idx',
  });

  pgm.addColumns('home_visits', {
    slot_id: { type: 'uuid', references: 'visit_slots(slot_id)', onDelete: 'SET NULL' },
    reschedule_count: { type: 'integer', notNull: true, default: 0 },
    adopter_cancelled: { type: 'boolean', notNull: true, default: false },
  });
  pgm.createIndex('home_visits', 'slot_id', {
    name: 'home_visits_open_slot_id_unique_idx',
    unique: true,
    where: `slot_id IS NOT NULL AND status <> 'cancelled'`,
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropIndex('home_visits', 'slot_id', { name: 'home_visits_open_slot_id_unique_idx' });
  pgm.dropColumns('home_visits', ['slot_id', 'reschedule_count', 'adopter_cancelled']);
  pgm.dropTable('visit_slots');
};
