import type { MigrationBuilder } from 'node-pg-migrate';

// History the application timeline needs and home_visits does not keep:
//  - home_visit_reschedules: one row per time a visit moved, with who moved it and when
//    (home_visits only keeps the latest reschedule_count).
//  - home_visit_outcomes: one row per recorded outcome, with who recorded it and when
//    (home_visits only keeps the current outcome and its last updater).
// No free text is stored in either: the reschedule reason and the outcome notes stay on
// home_visits, which the GDPR erasure scrubs, and these tables are never scrubbed.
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

  pgm.createTable('home_visit_outcomes', {
    outcome_event_id: { type: 'uuid', primaryKey: true },
    visit_id: {
      type: 'uuid',
      notNull: true,
      references: 'home_visits(visit_id)',
      onDelete: 'CASCADE',
    },
    recorded_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    recorded_by: { type: 'uuid' },
    outcome: { type: 'home_visit_outcome', notNull: true },
  });

  pgm.createIndex('home_visit_outcomes', ['visit_id', 'recorded_at'], {
    name: 'home_visit_outcomes_visit_id_at_idx',
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropTable('home_visit_outcomes');
  pgm.dropTable('home_visit_reschedules');
};
