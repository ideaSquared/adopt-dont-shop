#!/usr/bin/env node
/**
 * Shipped-migration immutability guard (VPS-23).
 *
 * A migration that has reached main has run against real databases, so editing,
 * deleting or renaming it makes a fresh database diverge from a migrated one. The
 * fix is always a new numbered migration. This script lists the numbered migration
 * files that a branch modifies, deletes or renames relative to origin/main (new
 * files are fine) and fails when there are any.
 */
import { execFileSync } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

import { MIGRATION_FILE_PATTERN } from './check-migration-backcompat.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// One-off exceptions, by exact old path. #2043 renamed this migration from its
// shipped 043 name, which databases that ran 043 cannot boot with; renaming it
// back to 043 is the fix. Never add a path here for a new rename.
export const ALLOWED_RENAMES_FROM = [
  'services/auth/src/migrations/044_grant_admin_applications_read_any.ts',
];

// Takes `git diff --name-status` output; returns the pre-existing numbered migration
// paths it modifies, deletes or renames away from.
export function findChangedShippedMigrations(nameStatusOutput) {
  return nameStatusOutput
    .split('\n')
    .map(line => line.split('\t'))
    .filter(([status]) => /^[MDR]/.test(status ?? ''))
    .filter(
      ([status, oldPath]) => !(/^R/.test(status ?? '') && ALLOWED_RENAMES_FROM.includes(oldPath))
    )
    .map(([, oldPath]) => oldPath)
    .filter(path => MIGRATION_FILE_PATTERN.test(path ?? ''));
}

function resolveBaseRef() {
  for (const ref of ['origin/main', 'main']) {
    try {
      execFileSync('git', ['rev-parse', '--verify', ref], { cwd: ROOT, stdio: 'pipe' });
      return ref;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

function main() {
  const base = resolveBaseRef();
  if (!base) {
    console.warn(
      'check-migration-immutable: could not resolve origin/main or main — skipping (nothing to diff against locally).'
    );
    return;
  }

  const output = execFileSync(
    'git',
    ['diff', '--name-status', '-M', '--diff-filter=MDR', `${base}...HEAD`, '--', 'services'],
    { cwd: ROOT, encoding: 'utf8' }
  );
  const changed = findChangedShippedMigrations(output);

  if (changed.length === 0) {
    console.log(`OK — no existing migration was modified, deleted or renamed relative to ${base}.`);
    return;
  }

  console.error(
    `check-migration-immutable: ${changed.length} shipped migration(s) changed relative to ${base}:`
  );
  changed.forEach(file => console.error(`  - ${file}`));
  console.error('Never edit a shipped migration; add a new NNN_snake_case.ts file instead.');
  console.error(
    'Renaming or renumbering counts too: databases that already ran the old name will fail to boot.'
  );
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
