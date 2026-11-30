// Smoke tests for the pnpm new-app / new-lib generators (ADS-994).
//
// Runs the REAL generator scripts into a throwaway temp root (via the
// ADS_GENERATOR_ROOT override) and asserts the generated package lands at the
// correct pnpm-workspace location with a convention-matching package name —
// the two things that were broken (output at repo root + npm-style
// "workspaces" registration). Deps are never installed (the app generator
// doesn't, and the lib generator is run with --skip-install), so these stay
// hermetic and fast.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  extractThresholdsFromSource,
  missingCoverageMetrics,
} from './lib/ratchet-coverage-core.mjs';
import { isWorkspaceCovered } from './lib/template-engine.mjs';

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));

// The canonical README section headings scripts/check-readmes.mjs enforces per
// workspace family. A freshly-scaffolded package must ship all of them so
// `pnpm check:readmes` passes with zero manual README edits (ADS-1059).
const SHARED_README_HEADINGS = [
  '## Purpose',
  '## Location in the architecture',
  '## Scripts',
  '## Environment variables consumed',
  '## Testing notes',
  '## Ownership',
];
const APP_README_HEADINGS = [...SHARED_README_HEADINGS, '## Public surface'];
const LIB_README_HEADINGS = [...SHARED_README_HEADINGS, '## Public API / exports'];

const WORKSPACE_MANIFEST = [
  'packages:',
  "  - 'apps/*'",
  "  - 'packages/*'",
  "  - 'services/*'",
  "  - 'e2e'",
  '',
].join('\n');

let root;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ads-gen-'));
  // The generators resolve their output base from ADS_GENERATOR_ROOT and read
  // pnpm-workspace.yaml from it, so seed a realistic manifest.
  writeFileSync(join(root, 'pnpm-workspace.yaml'), WORKSPACE_MANIFEST);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const runGenerator = (script, args) =>
  execFileSync('node', [join(SCRIPTS_DIR, script), ...args], {
    env: { ...process.env, ADS_GENERATOR_ROOT: root },
    encoding: 'utf8',
  });

describe('pnpm new-app (create-new-app.js)', () => {
  it('generates the app under apps/<slug> with the @adopt-dont-shop/app.<slug> name', () => {
    runGenerator('create-new-app.js', ['app.dashboard', '--template', 'minimal']);

    const pkgPath = join(root, 'apps', 'dashboard', 'package.json');
    expect(existsSync(pkgPath)).toBe(true);
    // NOT at the old broken location (repo root / app.dashboard).
    expect(existsSync(join(root, 'app.dashboard'))).toBe(false);

    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    expect(pkg.name).toBe('@adopt-dont-shop/app.dashboard');
  });

  it('leaves pnpm-workspace.yaml unchanged (apps/* already covers the new app)', () => {
    const before = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
    runGenerator('create-new-app.js', ['app.portal', '--template', 'minimal']);
    expect(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')).toBe(before);
  });

  it('scaffolds a README with every heading check:readmes requires for apps (ADS-1059)', () => {
    runGenerator('create-new-app.js', ['app.dashboard', '--template', 'minimal']);

    const readme = readFileSync(join(root, 'apps', 'dashboard', 'README.md'), 'utf8');
    for (const heading of APP_README_HEADINGS) {
      expect(readme).toContain(heading);
    }
  });
});

describe('pnpm new-lib (create-new-lib.js)', () => {
  it('generates the lib under packages/lib.<name> with the @adopt-dont-shop/lib.<name> name', () => {
    runGenerator('create-new-lib.js', [
      'widgets',
      'Widget helpers',
      '--type=utility',
      '--skip-install',
    ]);

    const pkgPath = join(root, 'packages', 'lib.widgets', 'package.json');
    expect(existsSync(pkgPath)).toBe(true);
    expect(existsSync(join(root, 'lib.widgets'))).toBe(false);

    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    expect(pkg.name).toBe('@adopt-dont-shop/lib.widgets');
  });

  it('does not add npm-style per-lib scripts to a root package.json', () => {
    // The old generator mutated a package.json "workspaces" array + added
    // dev:lib-*/build:lib-*/test:lib-* scripts. Nothing should touch a root
    // package.json now (there isn't even one in the temp root).
    runGenerator('create-new-lib.js', ['gadgets', '--type=utility', '--skip-install']);
    expect(existsSync(join(root, 'package.json'))).toBe(false);
  });

  it('scaffolds a README with every heading check:readmes requires for libs (ADS-1059)', () => {
    runGenerator('create-new-lib.js', [
      'widgets',
      'Widget helpers',
      '--type=utility',
      '--skip-install',
    ]);

    const readme = readFileSync(join(root, 'packages', 'lib.widgets', 'README.md'), 'utf8');
    for (const heading of LIB_README_HEADINGS) {
      expect(readme).toContain(heading);
    }
  });

  it('scaffold README template contains exactly the check:readmes package headings', () => {
    // Guard the source template (not just generated output): its `## ` headings
    // must be exactly the set FAMILY_HEADINGS.packages enforces in
    // scripts/check-readmes.mjs — no missing heading, no stray one.
    const template = readFileSync(
      join(SCRIPTS_DIR, 'templates', 'lib', 'common', 'README.md'),
      'utf8'
    );
    const headings = template
      .split('\n')
      .filter(line => line.startsWith('## '))
      .map(line => line.trim());
    expect([...headings].sort()).toEqual([...LIB_README_HEADINGS].sort());
  });

  it.each(['service', 'utility'])(
    'generates a %s lib vitest.config.ts that passes the coverage-threshold guard (ADS-1441)',
    type => {
      runGenerator('create-new-lib.js', ['widgets', `--type=${type}`, '--skip-install']);

      const config = readFileSync(
        join(root, 'packages', 'lib.widgets', 'vitest.config.ts'),
        'utf8'
      );
      expect(missingCoverageMetrics(extractThresholdsFromSource(config))).toEqual([]);
      expect(config).toContain('defineLibConfig');
      expect(config).not.toContain('mergeConfig');
    }
  );

  it.each(['service', 'utility'])(
    'declares the standard typescript peer range in a %s lib (ADS-1444)',
    type => {
      runGenerator('create-new-lib.js', ['widgets', `--type=${type}`, '--skip-install']);

      const pkg = JSON.parse(
        readFileSync(join(root, 'packages', 'lib.widgets', 'package.json'), 'utf8')
      );
      expect(pkg.peerDependencies.typescript).toBe('^6.0.3');
    }
  );

  it('prints a copy-pasteable workspace dependency using a dot, not a hyphen (ADS-1059)', () => {
    const output = runGenerator('create-new-lib.js', [
      'widgets',
      '--type=utility',
      '--skip-install',
    ]);

    // The "Use in apps" next-step must be a resolvable @adopt-dont-shop/lib.<name>
    // dependency — the old generator printed an unresolvable lib-<name>.
    expect(output).toContain('"@adopt-dont-shop/lib.widgets": "workspace:*"');
    expect(output).not.toContain('lib-widgets');
  });
});

describe('isWorkspaceCovered', () => {
  it('recognises a package already covered by a parent glob', () => {
    expect(isWorkspaceCovered(WORKSPACE_MANIFEST, 'apps/dashboard')).toBe(true);
    expect(isWorkspaceCovered(WORKSPACE_MANIFEST, 'packages/lib.widgets')).toBe(true);
    expect(isWorkspaceCovered(WORKSPACE_MANIFEST, 'e2e')).toBe(true);
  });

  it('reports an uncovered top-level location', () => {
    expect(isWorkspaceCovered(WORKSPACE_MANIFEST, 'tools/foo')).toBe(false);
  });
});
