import type { MigrationBuilder } from 'node-pg-migrate';

// Home-visit type, mode and video link (#1928, step 1 of #1753).
//
// Expand-only. Every existing row keeps working unchanged:
//   - visit_type defaults to 'home_check' and mode to 'in_person', so
//     pre-existing visits read exactly as before (the DEFAULT backfills them
//     when the column is added).
//   - video_link is nullable; it holds a pasted https URL and is only set when
//     mode = 'video' (the handlers validate the URL; the CHECKs below are the
//     database's last line of defence).
//   - scheduled_at is backfilled from scheduled_date + scheduled_time read as
//     Europe/London wall-clock time. It stays nullable so writers that only
//     know the date/time columns (e.g. raw test inserts) are not broken.
//
// Constrained value sets use varchar + CHECK, not a Postgres ENUM (see the
// db-migration skill), so adding a visit type later is an ordinary migration.

const VISIT_TYPES = ['home_check', 'meet_and_greet'];
const MODES = ['in_person', 'video'];

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.addColumns('home_visits', {
    visit_type: { type: 'varchar(32)', notNull: true, default: 'home_check' },
    mode: { type: 'varchar(16)', notNull: true, default: 'in_person' },
    video_link: { type: 'varchar(2048)' },
    scheduled_at: { type: 'timestamptz' },
  });

  pgm.addConstraint('home_visits', 'home_visits_visit_type_check', {
    check: `visit_type IN (${VISIT_TYPES.map(v => `'${v}'`).join(', ')})`,
  });
  pgm.addConstraint('home_visits', 'home_visits_mode_check', {
    check: `mode IN (${MODES.map(v => `'${v}'`).join(', ')})`,
  });
  pgm.addConstraint('home_visits', 'home_visits_video_link_mode_check', {
    check: `video_link IS NULL OR mode = 'video'`,
  });

  pgm.sql(`
    UPDATE home_visits
       SET scheduled_at = (scheduled_date + scheduled_time) AT TIME ZONE 'Europe/London'
     WHERE scheduled_at IS NULL;
  `);

  pgm.createIndex('home_visits', ['application_id', 'visit_type'], {
    name: 'home_visits_application_id_visit_type_idx',
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropIndex('home_visits', ['application_id', 'visit_type'], {
    name: 'home_visits_application_id_visit_type_idx',
  });
  pgm.dropConstraint('home_visits', 'home_visits_video_link_mode_check');
  pgm.dropConstraint('home_visits', 'home_visits_mode_check');
  pgm.dropConstraint('home_visits', 'home_visits_visit_type_check');
  pgm.dropColumns('home_visits', ['visit_type', 'mode', 'video_link', 'scheduled_at']);
};
