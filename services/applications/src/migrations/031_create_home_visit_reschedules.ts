import type { MigrationBuilder } from 'node-pg-migrate';

// One row per time a visit moved to a new slot, so the application timeline can show each
// reschedule with who moved it and when. home_visits only keeps the latest reschedule_count.
// No free text is stored here: the reschedule reason stays on home_visits.reschedule_reason,
// which the GDPR erasure scrubs, and this table is never scrubbed.
export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.createTable('home_visit_reschedules', {
    reschedule_id: { type: 'uuid', primaryKey: true },
    visit_id: {
      type: 'uuid',
      notNull: true,
      references: 'home_visits(visit_id)',
      onDelete: 'CASCADE',
    },
    rescheduled_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    rescheduled_by: { type: 'uuid' },
    from_scheduled_at: { type: 'timestamptz' },
    to_scheduled_at: { type: 'timestamptz' },
  });

  pgm.createIndex('home_visit_reschedules', ['visit_id', 'rescheduled_at'], {
    name: 'home_visit_reschedules_visit_id_at_idx',
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropTable('home_visit_reschedules');
};
