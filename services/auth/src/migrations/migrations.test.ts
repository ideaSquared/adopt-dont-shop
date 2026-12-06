import { readdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Smoke tests for the migration files in this directory. We don't run
// them against a real Postgres here — @adopt-dont-shop/db is already
// tested for the runner contract, and the migrations get exercised
// end-to-end by the docker-compose stack smoke (Phase 2.6).
//
// This file guards the things that break silently:
//   - every migration exports `up` and `down` functions
//   - the file naming convention stays consistent (lexicographic =
//     execution order; node-pg-migrate sorts the dir scan by filename)

const MIGRATIONS_DIR = dirname(fileURLToPath(import.meta.url));
const MIGRATION_FILENAME_PATTERN = /^\d{3}_[a-z0-9_]+\.ts$/;

// Migrations that reached main sharing a number with another one. They keep
// that number for good: staging's pgmigrations ledger holds the shipped name,
// and renaming it stops service-auth booting (node-pg-migrate's order check).
const SHIPPED_DUPLICATE_NUMBERS = ['043_grant_admin_applications_read_any.ts'];

async function listMigrationFiles(): Promise<string[]> {
  const entries = await readdir(MIGRATIONS_DIR);
  return entries.filter(f => MIGRATION_FILENAME_PATTERN.test(f)).sort((a, b) => a.localeCompare(b));
}

describe('auth migrations', () => {
  it('has migration files following the NNN_snake_case.ts naming convention', async () => {
    const files = await listMigrationFiles();
    expect(files.length).toBeGreaterThanOrEqual(7);
    for (const f of files) {
      expect(f).toMatch(MIGRATION_FILENAME_PATTERN);
    }
  });

  it('numbers migrations sequentially without gaps', async () => {
    const files = (await listMigrationFiles()).filter(f => !SHIPPED_DUPLICATE_NUMBERS.includes(f));
    const numbers = files.map(f => Number.parseInt(f.slice(0, 3), 10));
    for (let i = 0; i < numbers.length; i++) {
      expect(numbers[i]).toBe(i + 1);
    }
  });

  it.each([
    '001_create_users.ts',
    '002_create_roles.ts',
    '003_create_permissions.ts',
    '004_create_role_permissions.ts',
    '005_create_user_roles.ts',
    '006_create_refresh_tokens.ts',
    '007_create_revoked_tokens.ts',
    '015_add_tokens_valid_from.ts',
    '027_encrypt_totp_secrets.ts',
    '030_create_event_outbox.ts',
    '040_drop_events_permissions.ts',
    '041_seed_reports_read_rescue_permission.ts',
    '045_restrict_rescue_staff_admin_permissions.ts',
  ])('%s exports `up` and `down` functions', async filename => {
    const mod = (await import(`./${filename}`)) as {
      up: unknown;
      down: unknown;
    };
    expect(typeof mod.up).toBe('function');
    expect(typeof mod.down).toBe('function');
  });
});
