// Real-Postgres coverage for migration 028: visits ScheduleHomeVisit wrote with a UTC wall-clock
// date and time get the UK wall-clock of their scheduled_at; rows that already agree are untouched.
//
// Applies migrations 001-027, inserts rows through raw SQL as the old handler wrote them, then
// applies the rest and reads them back.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomBytes, randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { createDbClient, runMigrations } from '@adopt-dont-shop/db';

const MIGRATIONS_DIR = dirname(fileURLToPath(import.meta.url));
const LAST_MIGRATION_BEFORE_REPAIR = 27;
const MIGRATE_TIMEOUT_MS = 120_000;

const copyMigrations = async (keep: (n: number) => boolean): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'applications-migrations-'));
  const files = (await readdir(MIGRATIONS_DIR)).filter(f => /^\d{3}_[a-z0-9_]+\.ts$/.test(f));
  await Promise.all(
    files
      .filter(f => keep(Number.parseInt(f.slice(0, 3), 10)))
      .map(f => copyFile(join(MIGRATIONS_DIR, f), join(dir, f)))
  );
  return dir;
};

describe.skipIf(!process.env.DATABASE_URL)(
  'migration 028 wall-clock repair (real Postgres)',
  () => {
    const databaseUrl = process.env.DATABASE_URL ?? '';
    const schema = `applications_mig028_${randomBytes(4).toString('hex')}`;
    const dirs: string[] = [];

    afterAll(async () => {
      const pool = createDbClient({ connectionString: databaseUrl, schema: 'public' });
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
      await Promise.all(dirs.map(d => rm(d, { recursive: true, force: true })));
    });

    it(
      'moves a summer visit stored with a UTC wall-clock to UK time and leaves agreeing rows alone',
      async () => {
        const beforeDir = await copyMigrations(n => n <= LAST_MIGRATION_BEFORE_REPAIR);
        const fullDir = await copyMigrations(() => true);
        dirs.push(beforeDir, fullDir);

        await runMigrations({ databaseUrl, schema, migrationsDir: beforeDir });

        const pool = createDbClient({ connectionString: databaseUrl, schema });
        try {
          const applicationId = randomUUID();
          await pool.query(
            `INSERT INTO applications (application_id, user_id, rescue_id, pet_id, status)
           VALUES ($1, $2, $3, $4, 'under_review')`,
            [applicationId, randomUUID(), randomUUID(), randomUUID()]
          );
          const shiftedSummer = randomUUID();
          const shiftedPastMidnight = randomUUID();
          const correctSummer = randomUUID();
          const winter = randomUUID();
          // Each row needs its own visit_type or status: an application holds one open visit per type.
          await pool.query(
            `INSERT INTO home_visits
             (visit_id, application_id, scheduled_date, scheduled_time, scheduled_at, visit_type, status)
           VALUES ($1, $5, '2026-07-01', '09:00:00', '2026-07-01T09:00:00Z', 'home_check', 'completed'),
                  ($2, $5, '2026-07-01', '23:30:00', '2026-07-01T23:30:00Z', 'home_check', 'cancelled'),
                  ($3, $5, '2026-07-02', '10:00:00', '2026-07-02T09:00:00Z', 'home_check', 'scheduled'),
                  ($4, $5, '2026-01-15', '09:30:00', '2026-01-15T09:30:00Z', 'meet_and_greet', 'scheduled')`,
            [shiftedSummer, shiftedPastMidnight, correctSummer, winter, applicationId]
          );

          await runMigrations({ databaseUrl, schema, migrationsDir: fullDir });

          const { rows } = await pool.query<{
            visit_id: string;
            scheduled_date: string;
            scheduled_time: string;
            scheduled_at: Date;
          }>(
            `SELECT visit_id, scheduled_date::text, scheduled_time::text, scheduled_at
             FROM home_visits WHERE application_id = $1`,
            [applicationId]
          );
          const wallClock = (visitId: string): string | undefined => {
            const row = rows.find(r => r.visit_id === visitId);
            return (
              row && `${row.scheduled_date} ${row.scheduled_time} ${row.scheduled_at.toISOString()}`
            );
          };

          expect(wallClock(shiftedSummer)).toBe('2026-07-01 10:00:00 2026-07-01T09:00:00.000Z');
          expect(wallClock(shiftedPastMidnight)).toBe(
            '2026-07-02 00:30:00 2026-07-01T23:30:00.000Z'
          );
          expect(wallClock(correctSummer)).toBe('2026-07-02 10:00:00 2026-07-02T09:00:00.000Z');
          expect(wallClock(winter)).toBe('2026-01-15 09:30:00 2026-01-15T09:30:00.000Z');
        } finally {
          await pool.end();
        }
      },
      MIGRATE_TIMEOUT_MS
    );
  }
);
