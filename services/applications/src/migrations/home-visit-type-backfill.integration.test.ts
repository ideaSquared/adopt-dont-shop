// Real-Postgres coverage for migration 019 (#1928): rows that existed before
// the migration must keep working unchanged and gain a scheduled_at.
//
// Applies migrations 001-018, inserts legacy home_visits rows through raw SQL
// (as the pre-019 handlers did), then applies the rest and reads them back.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see
// docs/testing.md.
import { randomBytes, randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { createDbClient, runMigrations } from '@adopt-dont-shop/db';

const MIGRATIONS_DIR = dirname(fileURLToPath(import.meta.url));
const LAST_LEGACY_MIGRATION = 18;

// The first test applies every migration (twice over, in two passes), which
// overran Vitest's 10 s default on a loaded CI runner. The second test reuses
// the schema it leaves behind, so a timeout there fails both.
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

describe.skipIf(!process.env.DATABASE_URL)('migration 019 backfill (real Postgres)', () => {
  const databaseUrl = process.env.DATABASE_URL ?? '';
  const schema = `applications_mig019_${randomBytes(4).toString('hex')}`;
  const dirs: string[] = [];

  afterAll(async () => {
    const pool = createDbClient({ connectionString: databaseUrl, schema: 'public' });
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await pool.end();
    await Promise.all(dirs.map(d => rm(d, { recursive: true, force: true })));
  });

  it(
    'defaults existing visits to an in-person home_check and backfills scheduled_at as Europe/London',
    async () => {
      const legacyDir = await copyMigrations(n => n <= LAST_LEGACY_MIGRATION);
      const fullDir = await copyMigrations(() => true);
      dirs.push(legacyDir, fullDir);

      await runMigrations({ databaseUrl, schema, migrationsDir: legacyDir });

      const pool = createDbClient({ connectionString: databaseUrl, schema });
      try {
        const applicationId = randomUUID();
        await pool.query(
          `INSERT INTO applications (application_id, user_id, rescue_id, pet_id, status)
         VALUES ($1, $2, $3, $4, 'under_review')`,
          [applicationId, randomUUID(), randomUUID(), randomUUID()]
        );
        const summerVisit = randomUUID();
        const winterVisit = randomUUID();
        await pool.query(
          `INSERT INTO home_visits (visit_id, application_id, scheduled_date, scheduled_time, notes)
         VALUES ($1, $3, '2026-07-01', '14:00:00', 'bring a leash'),
                ($2, $3, '2026-01-15', '09:30:00', NULL)`,
          [summerVisit, winterVisit, applicationId]
        );

        await runMigrations({ databaseUrl, schema, migrationsDir: fullDir });

        const { rows } = await pool.query<{
          visit_id: string;
          visit_type: string;
          mode: string;
          video_link: string | null;
          scheduled_at: Date;
          notes: string | null;
          status: string;
        }>(
          `SELECT visit_id, visit_type, mode, video_link, scheduled_at, notes, status
           FROM home_visits WHERE application_id = $1`,
          [applicationId]
        );
        const byId = new Map(rows.map(r => [r.visit_id, r]));

        expect(byId.get(summerVisit)).toMatchObject({
          visit_type: 'home_check',
          mode: 'in_person',
          video_link: null,
          notes: 'bring a leash',
          status: 'scheduled',
        });
        // 14:00 BST (UTC+1) in July; 09:30 GMT in January.
        expect(byId.get(summerVisit)?.scheduled_at.toISOString()).toBe('2026-07-01T13:00:00.000Z');
        expect(byId.get(winterVisit)?.scheduled_at.toISOString()).toBe('2026-01-15T09:30:00.000Z');
      } finally {
        await pool.end();
      }
    },
    MIGRATE_TIMEOUT_MS
  );

  it('refuses a video link on an in-person visit and an unknown type or mode', async () => {
    const pool = createDbClient({ connectionString: databaseUrl, schema });
    try {
      const applicationId = randomUUID();
      await pool.query(
        `INSERT INTO applications (application_id, user_id, rescue_id, pet_id, status)
         VALUES ($1, $2, $3, $4, 'under_review')`,
        [applicationId, randomUUID(), randomUUID(), randomUUID()]
      );
      const insertVisit = (column: string, value: string) =>
        pool.query(
          `INSERT INTO home_visits (visit_id, application_id, scheduled_date, scheduled_time, ${column})
           VALUES ($1, $2, '2026-07-01', '14:00:00', $3)`,
          [randomUUID(), applicationId, value]
        );

      await expect(insertVisit('video_link', 'https://meet.example.org/a')).rejects.toThrow();
      await expect(insertVisit('visit_type', 'interview')).rejects.toThrow();
      await expect(insertVisit('mode', 'hologram')).rejects.toThrow();
    } finally {
      await pool.end();
    }
  });
});
