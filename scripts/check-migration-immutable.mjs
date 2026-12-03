#!/usr/bin/env node
/**
 * Shipped-migration immutability guard (VPS-23).
 *
 * A migration that has reached main has run against real databases, so editing,
 * deleting or renaming it makes a fresh database diverge from a migrated one. The
 * fix is always a new numbered migration. This script lists the numbered migration
 * files that a branch modifies, deletes or renames relative to origin/main (new
 * files are fine) and fails when there are any. The one exception is renumbering a
 * migration, unchanged, whose number is used twice on origin/main.
 */
import { execFileSync } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

import { MIGRATION_FILE_PATTERN } from './check-migration-backcompat.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const numberPrefix = path => path.slice(0, path.lastIndexOf('/') + 4);
const afterNumber = path => path.slice(path.lastIndexOf('/') + 4);

// A byte-identical rename (R100) that only changes the number of a migration whose
// number another migration on the base branch also uses. Two PRs that merge at the
// same time can each add `NNN_`; renumbering one is the only fix, and it is still
// refused once either file has been edited.
function isDuplicateNumberFix([status, oldPath, newPath], baseMigrationPaths) {
  const onlyNumberChanged =
    status === 'R100' && Boolean(newPath) && afterNumber(oldPath) === afterNumber(newPath ?? '');
  if (!onlyNumberChanged) {
    return false;
  }
  return baseMigrationPaths.some(
    path => path !== oldPath && numberPrefix(path) === numberPrefix(oldPath)
  );
}

// Takes `git diff --name-status` output and the numbered migration paths on the base
// branch; returns the pre-existing numbered migration paths the diff modifies,
// deletes or renames away from.
export function findChangedShippedMigrations(nameStatusOutput, baseMigrationPaths = []) {
  return nameStatusOutput
    .split('\n')
    .map(line => line.split('\t'))
    .filter(([status]) => /^[MDR]/.test(status ?? ''))
    .filter(([, oldPath]) => MIGRATION_FILE_PATTERN.test(oldPath ?? ''))
    .filter(change => !isDuplicateNumberFix(change, baseMigrationPaths))
    .map(([, oldPath]) => oldPath);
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
  const baseMigrationPaths = execFileSync(
    'git',
    ['ls-tree', '-r', '--name-only', base, '--', 'services'],
    { cwd: ROOT, encoding: 'utf8' }
  )
    .split('\n')
    .filter(path => MIGRATION_FILE_PATTERN.test(path));
  const changed = findChangedShippedMigrations(output, baseMigrationPaths);

  if (changed.length === 0) {
    console.log(`OK — no existing migration was modified, deleted or renamed relative to ${base}.`);
    return;
  }

  console.error(
    `check-migration-immutable: ${changed.length} shipped migration(s) changed relative to ${base}:`
  );
  changed.forEach(file => console.error(`  - ${file}`));
  console.error('Never edit a shipped migration; add a new NNN_snake_case.ts file instead.');
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
