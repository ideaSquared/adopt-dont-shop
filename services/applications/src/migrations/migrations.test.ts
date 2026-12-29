import { readdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Smoke tests for the migration files in this directory. We don't run
// them against a real Postgres here — @adopt-dont-shop/db is already
// tested for the runner contract, and the migrations get exercised
// end-to-end by the docker-compose stack smoke (Phase 5.F).
//
// This file guards the things that break silently:
//   - every migration exports `up` and `down` functions
//   - the file naming convention stays consistent (lexicographic =
//     execution order; node-pg-migrate sorts the dir scan by filename)

const MIGRATIONS_DIR = dirname(fileURLToPath(import.meta.url));
const MIGRATION_FILENAME_PATTERN = /^\d{3}_[a-z0-9_]+\.ts$/;

async function listMigrationFiles(): Promise<string[]> {
  const entries = await readdir(MIGRATIONS_DIR);
  return entries.filter(f => MIGRATION_FILENAME_PATTERN.test(f)).sort((a, b) => a.localeCompare(b));
}

describe('applications migrations', () => {
  it('has migration files following the NNN_snake_case.ts naming convention', async () => {
    const files = await listMigrationFiles();
    expect(files.length).toBeGreaterThanOrEqual(16);
    for (const f of files) {
      expect(f).toMatch(MIGRATION_FILENAME_PATTERN);
    }
  });

  it('numbers migrations sequentially without gaps', async () => {
    const files = await listMigrationFiles();
    const numbers = files.map(f => Number.parseInt(f.slice(0, 3), 10));
    for (let i = 0; i < numbers.length; i++) {
      expect(numbers[i]).toBe(i + 1);
    }
  });

  it.each([
    '001_create_application_events.ts',
    '002_create_applications.ts',
    '003_create_application_status_transitions.ts',
    '004_create_home_visits.ts',
    '005_create_home_visit_status_transitions.ts',
    '006_install_home_visit_status_propagation_trigger.ts',
    '007_create_application_drafts.ts',
    '008_create_application_documents.ts',
    '009_create_application_defaults.ts',
    '010_backfill_application_actioned_at.ts',
    '011_create_event_outbox.ts',
    '012_create_application_preferences.ts',
    '013_create_application_reference_checks.ts',
    '014_create_application_timeline_notes.ts',
    '015_create_scheduled_job_runs.ts',
    '016_add_application_search_columns.ts',
    '017_add_application_staff_nudge.ts',
    '018_create_adoption_check_ins.ts',
    '019_add_home_visit_type_mode_video_link.ts',
    '020_create_adoption_agreement_templates.ts',
    '021_create_application_landlord_consents.ts',
    '022_create_application_waitlist_entries.ts',
    '023_create_adoption_agreements.ts',
    '024_create_application_reference_requests.ts',
    '025_create_visit_slots.ts',
    '027_add_reference_request_reminder_and_expiry.ts',
    '028_create_home_visit_reschedules.ts',
    '029_repair_home_visit_wall_clock.ts',
    '030_add_application_adopter_erased_at.ts',
  ])('%s exports `up` and `down` functions', async filename => {
    const mod = (await import(`./${filename}`)) as {
      up: unknown;
      down: unknown;
    };
    expect(typeof mod.up).toBe('function');
    expect(typeof mod.down).toBe('function');
  });
});
