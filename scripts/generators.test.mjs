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
import { mkdtempSync, readdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as prettier from 'prettier';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  extractThresholdsFromSource,
  missingCoverageMetrics,
} from './lib/ratchet-coverage-core.mjs';
import { isWorkspaceCovered } from './lib/template-engine.mjs';
import { addDevVolume, addViteAlias } from './lib/wire-new-lib.mjs';

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(SCRIPTS_DIR, '..');
const APP_TEMPLATES = ['minimal', 'standard', 'enterprise'];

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

// Fixture copies of the two central files `pnpm new-lib` edits. The real ones are
// never touched by tests. Shapes mirror the repo: an alphabetical list with one
// out-of-order tail entry and one entry prettier wraps over several lines.
const VITE_FIXTURE = [
  "import { resolve } from 'path';",
  '',
  'export function getLibraryAliases(appDir: string, mode: string) {',
  '  const componentsAlias = {',
  "    '@adopt-dont-shop/lib.components': resolve(appDir, '../../packages/lib.components/src'),",
  '  };',
  '',
  "  if (mode !== 'development') {",
  '    return componentsAlias;',
  '  }',
  '',
  '  const libraryAliases = {',
  '    ...componentsAlias,',
  "    '@adopt-dont-shop/lib.account': resolve(appDir, '../../packages/lib.account/src'),",
  "    '@adopt-dont-shop/lib.chat': resolve(appDir, '../../packages/lib.chat/src'),",
  "    '@adopt-dont-shop/lib.support-tickets': resolve(",
  '      appDir,',
  "      '../../packages/lib.support-tickets/src'",
  '    ),',
  "    '@adopt-dont-shop/lib.invitations': resolve(appDir, '../../packages/lib.invitations/src'),",
  '  };',
  '',
  '  return libraryAliases;',
  '}',
  '',
].join('\n');

const COMPOSE_FIXTURE = [
  'name: adopt-dont-shop',
  '',
  'x-dev-volumes: &dev-volumes',
  '  - .:/app',
  '  - /app/node_modules',
  '  - /app/apps/admin/node_modules',
  '  - /app/packages/lib.account/node_modules',
  '  - /app/packages/lib.chat/node_modules',
  '  - /app/packages/proto/node_modules',
  '  - /app/services/auth/node_modules',
  '',
  'services:',
  '  database:',
  '    image: postgres',
  '',
].join('\n');

const aliasKeys = source =>
  [...source.matchAll(/^ {4}'(@adopt-dont-shop\/lib\.[^']+)':/gm)].map(m => m[1]);
const listFiles = dir =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name));
const volumeMounts = source => [...source.matchAll(/^ {2}- (\/app\/\S+)$/gm)].map(m => m[1]);

let root;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ads-gen-'));
  // The generators resolve their output base from ADS_GENERATOR_ROOT and read
  // pnpm-workspace.yaml from it, so seed a realistic manifest.
  writeFileSync(join(root, 'pnpm-workspace.yaml'), WORKSPACE_MANIFEST);
  // new-lib also edits these two central files under the same root.
  writeFileSync(join(root, 'vite.shared.config.ts'), VITE_FIXTURE);
  writeFileSync(join(root, 'docker-compose.dev.yml'), COMPOSE_FIXTURE);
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

describe.each(APP_TEMPLATES)('pnpm new-app --template %s', template => {
  const appDir = () => join(root, 'apps', 'dashboard');
  const generate = () =>
    runGenerator('create-new-app.js', ['app.dashboard', '--template', template]);

  it('writes Prettier-formatted files, so the app lint passes first time', async () => {
    generate();

    const config = join(REPO_ROOT, '.prettierrc');
    const unformatted = [];
    for (const file of listFiles(appDir())) {
      const { inferredParser } = await prettier.getFileInfo(file);
      if (!inferredParser) {
        continue;
      }
      const options = await prettier.resolveConfig(file, { config });
      const formatted = await prettier.check(readFileSync(file, 'utf8'), {
        ...options,
        filepath: file,
      });
      if (!formatted) {
        unformatted.push(file.slice(appDir().length + 1));
      }
    }
    expect(unformatted).toEqual([]);
  });

  it("declares the root package.json's engines.node, as check:catalog requires", () => {
    generate();

    const rootPkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
    const pkg = JSON.parse(readFileSync(join(appDir(), 'package.json'), 'utf8'));
    expect(pkg.engines.node).toBe(rootPkg.engines.node);
  });

  it('ships a test, so vitest run does not exit with "No test files found"', () => {
    generate();

    const tests = listFiles(join(appDir(), 'src')).filter(file => /\.test\.tsx?$/.test(file));
    expect(tests.length).toBeGreaterThan(0);
  });

  it('uses the shared library aliases and dev proxy from vite.shared.config', () => {
    generate();

    const vite = readFileSync(join(appDir(), 'vite.config.ts'), 'utf8');
    expect(vite).toContain('getLibraryAliases(__dirname, mode)');
    expect(vite).toContain('skipNodeModules(vanillaExtractPlugin())');
    expect(vite).toContain('proxy: getDevProxy(process.env)');
  });

  it('keeps tokens out of localStorage and logs nothing to the console (ADS-919)', () => {
    generate();

    const offenders = listFiles(join(appDir(), 'src')).filter(file =>
      /localStorage|console\./.test(readFileSync(file, 'utf8'))
    );
    expect(offenders).toEqual([]);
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
      expect(pkg.peerDependencies.typescript).toBe('^6.0.3 || ^7.0.0');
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

describe('pnpm new-lib central wiring (vite alias + dev volume)', () => {
  it.each(['service', 'utility'])(
    'adds the vite alias and the dev volume for a %s lib, in sorted position',
    type => {
      runGenerator('create-new-lib.js', ['billing', `--type=${type}`, '--skip-install']);

      const vite = readFileSync(join(root, 'vite.shared.config.ts'), 'utf8');
      expect(vite).toContain(
        "    '@adopt-dont-shop/lib.billing': resolve(appDir, '../../packages/lib.billing/src'),"
      );
      expect(aliasKeys(vite)).toEqual([
        '@adopt-dont-shop/lib.components',
        '@adopt-dont-shop/lib.account',
        '@adopt-dont-shop/lib.billing',
        '@adopt-dont-shop/lib.chat',
        '@adopt-dont-shop/lib.support-tickets',
        '@adopt-dont-shop/lib.invitations',
      ]);

      const compose = readFileSync(join(root, 'docker-compose.dev.yml'), 'utf8');
      expect(volumeMounts(compose)).toEqual([
        '/app/node_modules',
        '/app/apps/admin/node_modules',
        '/app/packages/lib.account/node_modules',
        '/app/packages/lib.billing/node_modules',
        '/app/packages/lib.chat/node_modules',
        '/app/packages/proto/node_modules',
        '/app/services/auth/node_modules',
      ]);
    }
  );

  it('does not duplicate entries when the generator runs again for the same name', () => {
    runGenerator('create-new-lib.js', ['billing', '--type=utility', '--skip-install']);
    const viteOnce = readFileSync(join(root, 'vite.shared.config.ts'), 'utf8');
    const composeOnce = readFileSync(join(root, 'docker-compose.dev.yml'), 'utf8');

    // Remove the scaffold so the generator runs again rather than refusing.
    rmSync(join(root, 'packages', 'lib.billing'), { recursive: true });
    runGenerator('create-new-lib.js', ['billing', '--type=utility', '--skip-install']);

    expect(readFileSync(join(root, 'vite.shared.config.ts'), 'utf8')).toBe(viteOnce);
    expect(readFileSync(join(root, 'docker-compose.dev.yml'), 'utf8')).toBe(composeOnce);
  });

  it('wraps a long alias exactly as prettier does for the existing long entries', () => {
    const vite = addViteAlias(VITE_FIXTURE, 'a-very-long-library-name-for-wrapping');
    expect(vite).toContain(
      [
        "    '@adopt-dont-shop/lib.a-very-long-library-name-for-wrapping': resolve(",
        '      appDir,',
        "      '../../packages/lib.a-very-long-library-name-for-wrapping/src'",
        '    ),',
      ].join('\n')
    );
    expect(vite.split('\n').every(line => line.length <= 100)).toBe(true);
  });

  it('appends after the last entry when the new lib sorts after every existing one', () => {
    const vite = addViteAlias(VITE_FIXTURE, 'zebra');
    expect(aliasKeys(vite).at(-1)).toBe('@adopt-dont-shop/lib.zebra');
    expect(vite).toContain('  };\n\n  return libraryAliases;');

    const compose = addDevVolume(COMPOSE_FIXTURE, 'zebra');
    expect(volumeMounts(compose)).toContain('/app/packages/lib.zebra/node_modules');
    expect(compose).toContain('  - /app/services/auth/node_modules\n\nservices:');
  });

  it('leaves a source that already has the entry byte-identical', () => {
    expect(addViteAlias(VITE_FIXTURE, 'chat')).toBe(VITE_FIXTURE);
    expect(addDevVolume(COMPOSE_FIXTURE, 'chat')).toBe(COMPOSE_FIXTURE);
  });

  it('fails loudly, creating nothing, when the vite alias block is missing', () => {
    const broken = 'export const nothing = 1;\n';
    writeFileSync(join(root, 'vite.shared.config.ts'), broken);

    expect(() => addViteAlias(broken, 'billing')).toThrow(/libraryAliases/);
    expect(() =>
      runGenerator('create-new-lib.js', ['billing', '--type=utility', '--skip-install'])
    ).toThrow();
    expect(existsSync(join(root, 'packages', 'lib.billing'))).toBe(false);
    // Neither central file may be half-edited.
    expect(readFileSync(join(root, 'vite.shared.config.ts'), 'utf8')).toBe(broken);
    expect(readFileSync(join(root, 'docker-compose.dev.yml'), 'utf8')).toBe(COMPOSE_FIXTURE);
  });

  it('fails loudly when the x-dev-volumes anchor is missing', () => {
    expect(() => addDevVolume('services:\n  a: {}\n', 'billing')).toThrow(/x-dev-volumes/);
  });

  it('no longer prints a manual-step reminder for the alias or the volume', () => {
    const output = runGenerator('create-new-lib.js', [
      'billing',
      '--type=utility',
      '--skip-install',
    ]);
    expect(output).not.toContain('manual step');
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
