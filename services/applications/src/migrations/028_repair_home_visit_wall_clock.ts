import type { MigrationBuilder } from 'node-pg-migrate';

// Repairs home_visits rows whose scheduled_date / scheduled_time disagree with scheduled_at.
//
// Until this release ScheduleHomeVisit wrote the UTC wall-clock of the requested instant into
// scheduled_date / scheduled_time, while every other reader and writer (UpdateHomeVisit, the
// visit-booking handlers, migration 019) treats those columns as Europe/London wall-clock. During
// British Summer Time the two differ by an hour: a visit at 10:00 UK time was stored as 09:00.
//
// scheduled_at on those rows is the instant the staff member picked, so it is the source of
// truth: the date and time are recomputed from it. Rows that already agree are left alone, which
// is every row written in winter and every row written by the other paths.
//
// Not repaired, because nothing in the row distinguishes them: visits scheduled through
// ScheduleHomeVisit in summer before migration 019 ran. 019 derived their scheduled_at from the
// already-shifted date and time, so all three columns agree with each other an hour early.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(`
    UPDATE home_visits
       SET scheduled_date = (scheduled_at AT TIME ZONE 'Europe/London')::date,
           scheduled_time = (scheduled_at AT TIME ZONE 'Europe/London')::time
     WHERE scheduled_at IS NOT NULL
       AND (scheduled_date + scheduled_time) AT TIME ZONE 'Europe/London' <> scheduled_at;
  `);
};

// A data repair: the previous values were wrong and are not kept, so there is nothing to restore.
export const down = async (): Promise<void> => {};
