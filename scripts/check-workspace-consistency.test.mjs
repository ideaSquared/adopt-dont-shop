import { describe, expect, it } from 'vitest';

import {
  checkAppsArePrivate,
  checkBuildToolVersionSkew,
  checkLibsDeclareFiles,
  checkLintFormatScripts,
  checkMaximumConfigsDrift,
  checkNoEmitTaskOutputs,
  checkScriptBodyDrift,
  checkTemplateDepDrift,
  checkTestingLibraryReactNeedsReactDom,
  checkTurboTestInputParity,
  checkToolVersionsDrift,
  checkVitestWorkspace,
  checkWorkspaceDriftGuardsCoveredByCiLocal,
  computeExpectedCachePaths,
  computeExpectedDevVolumeMounts,
  extractCiFilterGroups,
  extractJobBlock,
  filterMatches,
  findGuardScriptFiles,
  findMissingCoverageThresholds,
  findRootScriptForGuardFile,
  findUncoveredPackages,
  isRunByCiLocal,
  listCoverageGatedPackages,
  parseDevVolumesAnchor,
  parseMaximumConfigs,
  parseSetupWorkspaceCachePaths,
  parseWorkspaceGlobs,
  rootAuthoritativeRange,
} from './check-workspace-consistency.mjs';

describe('checkVitestWorkspace (ADS-1108)', () => {
  it('reports no missing entries for a real lib with a vitest.config.ts on disk', () => {
    // Regression guard: this previously passed only because
    // vitest.workspace.ts's source text still contained the legacy
    // 'packages/lib.*/vitest.config.ts' glob string in a comment. It now
    // verifies real vitest.workspace.ts project discovery instead, so this
    // must still report lib.api as covered.
    expect(checkVitestWorkspace(['lib.api'])).toEqual([]);
  });

  it('does not report a lib that has no vitest.config.ts on disk', () => {
    expect(checkVitestWorkspace(['lib.does-not-exist'])).toEqual([]);
  });
});

describe('parseDevVolumesAnchor (ADS-987)', () => {
  it('extracts every mount target listed under the x-dev-volumes anchor', () => {
    const compose = [
      'x-dev-build: &dev-build',
      '  image: foo:latest',
      '',
      'x-dev-volumes: &dev-volumes',
      '  - .:/app',
      '  - /app/node_modules',
      '  - /app/apps/admin/node_modules',
      '  - /app/packages/lib.api/node_modules',
      '',
      'services:',
      '  app-admin:',
      '    volumes: *dev-volumes',
    ].join('\n');

    expect(parseDevVolumesAnchor(compose)).toEqual([
      '.:/app',
      '/app/node_modules',
      '/app/apps/admin/node_modules',
      '/app/packages/lib.api/node_modules',
    ]);
  });

  it('returns null when the anchor is missing', () => {
    expect(parseDevVolumesAnchor('services:\n  app-admin:\n    image: foo\n')).toBeNull();
  });
});

describe('computeExpectedDevVolumeMounts (ADS-987)', () => {
  it('builds one node_modules mount per app, e2e, package, and service, plus the root', () => {
    const mounts = computeExpectedDevVolumeMounts(
      ['app.admin', 'app.client'],
      ['lib.api', 'db'],
      ['gateway', 'auth']
    );

    expect(mounts).toEqual([
      '/app/node_modules',
      '/app/apps/admin/node_modules',
      '/app/apps/client/node_modules',
      '/app/e2e/node_modules',
      '/app/packages/lib.api/node_modules',
      '/app/packages/db/node_modules',
      '/app/services/gateway/node_modules',
      '/app/services/auth/node_modules',
    ]);
  });
});

describe('rootAuthoritativeRange (ADS-980)', () => {
  it('prefers a pnpm.overrides entry over dependencies/devDependencies', () => {
    const rootPkg = {
      dependencies: { react: '^19.2.7' },
      pnpm: { overrides: { react: '19.2.7' } },
    };
    expect(rootAuthoritativeRange(rootPkg, 'react')).toBe('19.2.7');
  });

  it('falls back to dependencies, then devDependencies, when there is no override', () => {
    const rootPkg = {
      dependencies: { react: '^19.2.7' },
      devDependencies: { typescript: '^6.0.3' },
    };
    expect(rootAuthoritativeRange(rootPkg, 'react')).toBe('^19.2.7');
    expect(rootAuthoritativeRange(rootPkg, 'typescript')).toBe('^6.0.3');
  });

  it('returns null when the root does not pin the dependency at all', () => {
    expect(rootAuthoritativeRange({}, 'left-pad')).toBeNull();
  });
});

describe('checkTemplateDepDrift (ADS-980)', () => {
  const rootPkg = {
    devDependencies: { typescript: '^6.0.3', eslint: '^10.5.0' },
    pnpm: { overrides: { react: '19.2.7' } },
  };

  it('reports no drift when a template dependency range overlaps the root', () => {
    const templatePkg = { devDependencies: { typescript: '^6.0.3' } };
    expect(
      checkTemplateDepDrift('scripts/templates/lib/service/package.json', templatePkg, rootPkg)
    ).toEqual([]);
  });

  it('flags a template dependency whose range cannot resolve to the root pin', () => {
    const templatePkg = { devDependencies: { typescript: '^5.0.2' } };
    const failures = checkTemplateDepDrift(
      'scripts/templates/app/standard/package.json',
      templatePkg,
      rootPkg
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain(
      "'typescript': '^5.0.2' does not overlap the workspace root's '^6.0.3'"
    );
  });

  it('checks a dependency declared under an override, not just dependencies/devDependencies', () => {
    const templatePkg = { dependencies: { react: '^18.3.1' } };
    const failures = checkTemplateDepDrift(
      'scripts/templates/app/minimal/package.json',
      templatePkg,
      rootPkg
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain(
      "'react': '^18.3.1' does not overlap the workspace root's '19.2.7'"
    );
  });

  it('accepts the catalog protocol, whose range is declared once in pnpm-workspace.yaml', () => {
    const templatePkg = { dependencies: { react: 'catalog:' } };
    expect(
      checkTemplateDepDrift('scripts/templates/app/minimal/package.json', templatePkg, rootPkg)
    ).toEqual([]);
  });

  it('ignores dependencies the root does not track at all', () => {
    const templatePkg = { dependencies: { 'left-pad': '^1.0.0' } };
    expect(
      checkTemplateDepDrift('scripts/templates/lib/utility/package.json', templatePkg, rootPkg)
    ).toEqual([]);
  });
});

describe('checkNoEmitTaskOutputs (ADS-1000)', () => {
  it('flags a --noEmit task that declares dist/ outputs', () => {
    const turboConfig = {
      tasks: {
        'type-check': { dependsOn: ['^build'], outputs: ['**/.tsbuildinfo', 'dist/**/*.d.ts'] },
      },
    };
    const failures = checkNoEmitTaskOutputs(turboConfig);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("'type-check' task declares dist/ output(s)");
  });

  it('passes when the --noEmit task declares no dist/ outputs', () => {
    const turboConfig = {
      tasks: {
        'type-check': { dependsOn: ['^build'], outputs: [] },
      },
    };
    expect(checkNoEmitTaskOutputs(turboConfig)).toEqual([]);
  });

  it('ignores a task with no configured outputs at all', () => {
    const turboConfig = { tasks: { 'type-check': { dependsOn: ['^build'] } } };
    expect(checkNoEmitTaskOutputs(turboConfig)).toEqual([]);
  });

  it('ignores tasks not present in turbo.json', () => {
    expect(checkNoEmitTaskOutputs({ tasks: {} })).toEqual([]);
  });
});

describe('checkTurboTestInputParity (ADS-1410)', () => {
  const typeCheckInputs = [
    'src/**',
    'test/**',
    'tests/**',
    'fixtures/**',
    'helpers/**',
    '$TURBO_ROOT$/tsconfig.base.json',
    '$TURBO_ROOT$/tsconfig.lib.base.json',
    '$TURBO_ROOT$/tsconfig.service.base.json',
    '$TURBO_ROOT$/tsconfig.cjs.base.json',
  ];

  it('flags test and test:coverage inputs that omit what type-check hashes', () => {
    const stale = ['src/**', 'test/**/*.ts', '$TURBO_ROOT$/tsconfig.base.json'];
    const failures = checkTurboTestInputParity({
      tasks: {
        'type-check': { inputs: typeCheckInputs },
        test: { inputs: stale },
        'test:coverage': { inputs: stale },
      },
    });
    expect(failures).toHaveLength(2);
    expect(failures[0]).toContain("'test'");
    expect(failures[0]).toContain('$TURBO_ROOT$/tsconfig.service.base.json');
    expect(failures[0]).toContain('fixtures/**');
    expect(failures[1]).toContain("'test:coverage'");
  });

  it('passes when test tasks cover every base tsconfig and test-dir glob', () => {
    expect(
      checkTurboTestInputParity({
        tasks: {
          'type-check': { inputs: typeCheckInputs },
          test: { inputs: [...typeCheckInputs, 'vitest.config.ts'] },
          'test:coverage': { inputs: typeCheckInputs },
        },
      })
    ).toEqual([]);
  });

  it('holds for the real turbo.json', async () => {
    const { readFileSync } = await import('node:fs');
    const turboConfig = JSON.parse(readFileSync(new URL('../turbo.json', import.meta.url), 'utf8'));
    expect(checkTurboTestInputParity(turboConfig)).toEqual([]);
  });
});

describe('checkToolVersionsDrift (ADS-943)', () => {
  it('passes when nodejs major and pnpm version match .nvmrc / packageManager', () => {
    const failures = checkToolVersionsDrift(
      '22.15.1\n',
      'pnpm@10.34.3',
      'nodejs 22.15.1\npnpm 10.34.3\n'
    );
    expect(failures).toEqual([]);
  });

  it('flags a nodejs major mismatch against .nvmrc', () => {
    const failures = checkToolVersionsDrift(
      '22.15.1\n',
      'pnpm@10.34.3',
      'nodejs 20.11.0\npnpm 10.34.3\n'
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('nodejs');
  });

  it('flags a pnpm version mismatch against package.json packageManager', () => {
    const failures = checkToolVersionsDrift(
      '22.15.1\n',
      'pnpm@10.34.3',
      'nodejs 22.15.1\npnpm 9.0.0\n'
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('pnpm');
  });

  it('flags a missing nodejs or pnpm line', () => {
    const failures = checkToolVersionsDrift('22.15.1\n', 'pnpm@10.34.3', 'pnpm 10.34.3\n');
    expect(failures).toEqual(["[.tool-versions] missing a 'nodejs <version>' line (ADS-943)."]);
  });
});

describe('findMissingCoverageThresholds (ADS-1004)', () => {
  const declared = [
    '      thresholds: {',
    '        statements: 94,',
    '        branches: 89,',
    '        functions: 99,',
    '        lines: 94,',
    '      },',
  ].join('\n');

  it('passes a package that declares all four coverage thresholds', () => {
    expect(
      findMissingCoverageThresholds([
        { path: 'packages/lib.api/vitest.config.ts', contents: declared },
      ])
    ).toEqual([]);
  });

  it('passes a package that deliberately declares all-zero thresholds with a rationale comment', () => {
    const allZero = [
      '      // ADS-717: held at 0 until pre-existing test failures are fixed.',
      '      thresholds: {',
      '        statements: 0,',
      '        branches: 0,',
      '        functions: 0,',
      '        lines: 0,',
      '      },',
    ].join('\n');
    expect(
      findMissingCoverageThresholds([
        { path: 'packages/lib.dev-tools/vitest.config.ts', contents: allZero },
      ])
    ).toEqual([]);
  });

  it('flags a newly-scaffolded service that never overrides the shared 0% default, with the real path', () => {
    const noOverride = [
      "import { defineServiceConfig } from '../../vitest.shared.config';",
      '',
      'export default defineServiceConfig();',
      '',
    ].join('\n');

    const failures = findMissingCoverageThresholds([
      { path: 'services/new-service/vitest.config.ts', contents: noOverride },
    ]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('[services/new-service/vitest.config.ts]');
    expect(failures[0]).toContain('statements, branches, functions, lines');
  });

  it('flags only the metrics that are actually missing', () => {
    const partial = '        statements: 80,\n        branches: 80,\n';
    const failures = findMissingCoverageThresholds([
      { path: 'packages/lib.partial/vitest.config.ts', contents: partial },
    ]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('functions, lines');
    expect(failures[0]).not.toContain('statements,');
  });

  it('flags a package whose vitest.config.ts is missing or unreadable, with the real repo-relative path', () => {
    const failures = findMissingCoverageThresholds([
      { path: 'services/new-service/vitest.config.ts', contents: null },
    ]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('[services/new-service/vitest.config.ts]');
    expect(failures[0]).toContain('missing or unreadable');
  });
});

describe('listCoverageGatedPackages (ADS-1243)', () => {
  it('gates hand-written non-lib packages and excludes lib.*, generated proto, and configs without a vitest.config.ts', () => {
    const gated = listCoverageGatedPackages([
      'authz',
      'events',
      'lib.api',
      'proto',
      'eslint-config-base',
    ]);
    // Security-critical + hand-written non-lib packages are gated.
    expect(gated).toContain('authz');
    expect(gated).toContain('events');
    // lib.* is enforced via listLibs(), not here.
    expect(gated).not.toContain('lib.api');
    // Generated ts-proto output is not worth a coverage floor.
    expect(gated).not.toContain('proto');
    // eslint-config-* ship no vitest.config.ts, so the existsSync filter drops them.
    expect(gated).not.toContain('eslint-config-base');
  });
});

describe('CI test-filter reachability (ADS-1029)', () => {
  const ci = [
    '      - uses: ./.github/actions/run-package-tests',
    '        with:',
    "          filter: '@adopt-dont-shop/app.${{ matrix.app }}'",
    '    strategy:',
    '      matrix:',
    '        app: [client, admin, rescue]',
    '      - uses: ./.github/actions/run-package-tests',
    '        with:',
    "          filter: '@adopt-dont-shop/lib.*'",
    '      - uses: ./.github/actions/run-package-tests',
    '        with:',
    "          filter: './packages/*'",
    "          additional-filter: '!@adopt-dont-shop/lib.*'",
    '      - uses: ./.github/actions/run-package-tests',
    '        with:',
    "          filter: '@adopt-dont-shop/service.*'",
  ].join('\n');

  describe('filterMatches', () => {
    it('matches a name glob against the package name', () => {
      expect(
        filterMatches('@adopt-dont-shop/lib.*', {
          name: '@adopt-dont-shop/lib.api',
          dir: 'packages/lib.api',
        })
      ).toBe(true);
      expect(
        filterMatches('@adopt-dont-shop/lib.*', {
          name: '@adopt-dont-shop/authz',
          dir: 'packages/authz',
        })
      ).toBe(false);
    });

    it('matches a brace-list against the package name', () => {
      const f = '@adopt-dont-shop/app.{client,admin,rescue}';
      expect(filterMatches(f, { name: '@adopt-dont-shop/app.admin', dir: 'apps/admin' })).toBe(
        true
      );
      expect(
        filterMatches(f, { name: '@adopt-dont-shop/app.marketing', dir: 'apps/marketing' })
      ).toBe(false);
    });

    it('matches a path selector against the package directory', () => {
      expect(
        filterMatches('./packages/*', { name: '@adopt-dont-shop/authz', dir: 'packages/authz' })
      ).toBe(true);
      expect(
        filterMatches('./packages/*', {
          name: '@adopt-dont-shop/service.auth',
          dir: 'services/auth',
        })
      ).toBe(false);
    });
  });

  describe('extractCiFilterGroups', () => {
    it('groups each job filter and expands the frontend matrix', () => {
      const groups = extractCiFilterGroups(ci);
      expect(groups).toContainEqual({
        includes: [
          '@adopt-dont-shop/app.client',
          '@adopt-dont-shop/app.admin',
          '@adopt-dont-shop/app.rescue',
        ],
        excludes: [],
      });
      expect(groups).toContainEqual({
        includes: ['./packages/*'],
        excludes: ['@adopt-dont-shop/lib.*'],
      });
    });
  });

  describe('extractCiFilterGroups with a dynamic app matrix', () => {
    // The changes job emits the affected apps as JSON, so the matrix can hold
    // any workspace app; the guard must treat that as every app.
    const dynamicCi = ci.replace(
      '        app: [client, admin, rescue]',
      '        app: ${{ fromJSON(needs.changes.outputs.apps) }}'
    );

    it('expands to every workspace app', () => {
      const groups = extractCiFilterGroups(dynamicCi, ['client', 'admin', 'rescue']);
      expect(groups).toContainEqual({
        includes: [
          '@adopt-dont-shop/app.client',
          '@adopt-dont-shop/app.admin',
          '@adopt-dont-shop/app.rescue',
        ],
        excludes: [],
      });
    });

    it('leaves an app out of coverage when it is not a workspace app', () => {
      const groups = extractCiFilterGroups(dynamicCi, ['client']);
      expect(
        findUncoveredPackages([{ name: '@adopt-dont-shop/app.admin', dir: 'apps/admin' }], groups)
      ).toHaveLength(1);
    });
  });

  describe('findUncoveredPackages', () => {
    const groups = extractCiFilterGroups(ci);

    it('treats lib, non-lib, app and service packages as covered', () => {
      const pkgs = [
        { name: '@adopt-dont-shop/lib.api', dir: 'packages/lib.api' },
        { name: '@adopt-dont-shop/authz', dir: 'packages/authz' },
        { name: '@adopt-dont-shop/app.admin', dir: 'apps/admin' },
        { name: '@adopt-dont-shop/service.auth', dir: 'services/auth' },
      ];
      expect(findUncoveredPackages(pkgs, groups)).toEqual([]);
    });

    it('does not let ./packages/* re-cover a lib excluded by !lib.*', () => {
      // lib.api is covered by the lib.* group, but must NOT be covered by the
      // packages group (whose exclude removes it) — verified by the group shape.
      const packagesGroup = groups.find(g => g.includes.includes('./packages/*'));
      expect(
        findUncoveredPackages(
          [{ name: '@adopt-dont-shop/lib.api', dir: 'packages/lib.api' }],
          [packagesGroup]
        )
      ).toHaveLength(1);
    });

    it('flags a package that escapes every filter', () => {
      const rogue = { name: '@adopt-dont-shop/rogue', dir: 'tools/rogue' };
      expect(findUncoveredPackages([rogue], groups)).toEqual([rogue]);
    });
  });
});

describe('workspace-drift guard / ci:local parity (ADS-1002)', () => {
  const ciYaml = [
    'jobs:',
    '  workspace-drift:',
    '    steps:',
    '      - name: Verify workspace consistency',
    '        run: node scripts/check-workspace-consistency.mjs',
    '      - name: Verify CSP headers',
    '        run: pnpm check:csp',
    '  changes:',
    '    steps:',
    '      - run: node scripts/check-docs-freshness.mjs --check-external',
  ].join('\n');

  describe('extractJobBlock', () => {
    it('extracts only the named job, stopping at the next top-level job key', () => {
      const block = extractJobBlock(ciYaml, 'workspace-drift');
      expect(block).toContain('check-workspace-consistency.mjs');
      expect(block).toContain('pnpm check:csp');
      expect(block).not.toContain('check-docs-freshness.mjs');
    });

    it('returns null when the job is not found', () => {
      expect(extractJobBlock(ciYaml, 'no-such-job')).toBeNull();
    });
  });

  describe('findGuardScriptFiles', () => {
    const rootScripts = {
      'check:csp': 'node scripts/check-csp-headers.mjs',
      'check:workspaces': 'node scripts/check-workspace-consistency.mjs',
    };

    it('finds guard files invoked directly with node', () => {
      expect(
        findGuardScriptFiles('run: node scripts/check-workspace-consistency.mjs', rootScripts)
      ).toEqual(['check-workspace-consistency.mjs']);
    });

    it('resolves guard files invoked indirectly via a wrapping pnpm script', () => {
      expect(findGuardScriptFiles('run: pnpm check:csp', rootScripts)).toEqual([
        'check-csp-headers.mjs',
      ]);
    });

    it('ignores a pnpm script reference with no matching root script', () => {
      expect(findGuardScriptFiles('run: pnpm check:unknown', rootScripts)).toEqual([]);
    });
  });

  describe('findRootScriptForGuardFile', () => {
    it('finds the script name wrapping a given guard file', () => {
      const rootScripts = { 'check:csp': 'node scripts/check-csp-headers.mjs' };
      expect(findRootScriptForGuardFile('check-csp-headers.mjs', rootScripts)).toBe('check:csp');
    });

    it('returns null when no root script wraps the file', () => {
      expect(findRootScriptForGuardFile('check-new-guard.mjs', {})).toBeNull();
    });
  });

  describe('isRunByCiLocal', () => {
    it('is true when ci:local invokes the script by name', () => {
      expect(
        isRunByCiLocal('check:csp', 'pnpm format:check && pnpm check:csp && pnpm test:scripts')
      ).toBe(true);
    });

    it('is false when ci:local does not invoke the script', () => {
      expect(isRunByCiLocal('check:csp', 'pnpm format:check && pnpm test:scripts')).toBe(false);
    });
  });

  describe('checkWorkspaceDriftGuardsCoveredByCiLocal', () => {
    it('passes when every workspace-drift guard has a ci:local-covered root script', () => {
      const rootPkg = {
        scripts: {
          'check:csp': 'node scripts/check-csp-headers.mjs',
          'check:workspaces': 'node scripts/check-workspace-consistency.mjs',
          'ci:local': 'pnpm format:check && pnpm check:workspaces && pnpm check:csp',
        },
      };
      expect(checkWorkspaceDriftGuardsCoveredByCiLocal(ciYaml, rootPkg)).toEqual([]);
    });

    it('fails when a guard script has no wrapping root package.json script', () => {
      const yaml = [
        'jobs:',
        '  workspace-drift:',
        '    steps:',
        '      - run: node scripts/check-new-guard.mjs',
      ].join('\n');
      const rootPkg = { scripts: { 'ci:local': 'pnpm format:check' } };
      const failures = checkWorkspaceDriftGuardsCoveredByCiLocal(yaml, rootPkg);
      expect(failures).toHaveLength(1);
      expect(failures[0]).toContain('scripts/check-new-guard.mjs');
      expect(failures[0]).toContain('no root package.json script wraps it');
    });

    it('fails when the wrapping root script exists but ci:local does not run it', () => {
      const yaml = [
        'jobs:',
        '  workspace-drift:',
        '    steps:',
        '      - run: pnpm check:new-guard',
      ].join('\n');
      const rootPkg = {
        scripts: {
          'check:new-guard': 'node scripts/check-new-guard.mjs',
          'ci:local': 'pnpm format:check',
        },
      };
      const failures = checkWorkspaceDriftGuardsCoveredByCiLocal(yaml, rootPkg);
      expect(failures).toHaveLength(1);
      expect(failures[0]).toContain("does not run 'check:new-guard'");
    });

    it('fails with a clear message when the workspace-drift job cannot be found', () => {
      const failures = checkWorkspaceDriftGuardsCoveredByCiLocal(
        'jobs:\n  changes:\n    steps: []',
        {
          scripts: {},
        }
      );
      expect(failures).toEqual([
        "[ci.yml] could not find the 'workspace-drift' job — expected a top-level '  workspace-drift:' key (ADS-1002).",
      ]);
    });
  });
});

describe('checkLintFormatScripts (ADS-1003)', () => {
  it('reports no drift when lint, format and format:check are all present', () => {
    const scripts = {
      lint: 'eslint .',
      format: 'prettier --write .',
      'format:check': 'prettier --check .',
    };
    expect(checkLintFormatScripts('e2e', scripts)).toEqual([]);
  });

  it('flags every missing script by name', () => {
    const failures = checkLintFormatScripts('e2e', { test: 'playwright test' });
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('[e2e] missing scripts: lint, format, format:check');
  });

  it('flags only the scripts that are actually missing', () => {
    const failures = checkLintFormatScripts('services/auth', { lint: 'eslint src' });
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('missing scripts: format, format:check');
  });
});

describe('checkAppsArePrivate (ADS-1222)', () => {
  it('passes when every app package.json declares private: true', () => {
    const entries = [
      { dir: 'apps/admin', pkg: { name: '@adopt-dont-shop/app.admin', private: true } },
      { dir: 'apps/client', pkg: { name: '@adopt-dont-shop/app.client', private: true } },
    ];
    expect(checkAppsArePrivate(entries)).toEqual([]);
  });

  it('flags an app package.json missing private: true', () => {
    const entries = [
      { dir: 'apps/admin', pkg: { name: '@adopt-dont-shop/app.admin' } },
      { dir: 'apps/client', pkg: { name: '@adopt-dont-shop/app.client', private: true } },
    ];
    const failures = checkAppsArePrivate(entries);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('[apps/admin/package.json]');
    expect(failures[0]).toContain("missing 'private: true'");
  });

  it('flags private: false the same as a missing field', () => {
    const entries = [{ dir: 'apps/admin', pkg: { private: false } }];
    expect(checkAppsArePrivate(entries)).toHaveLength(1);
  });
});

describe('checkLibsDeclareFiles (ADS-1222)', () => {
  it('passes when every non-private lib declares a files array', () => {
    const entries = [
      { dir: 'packages/lib.api', pkg: { files: ['dist', 'README.md'] } },
      { dir: 'packages/lib.audit-logs', pkg: { files: ['dist', 'README.md'] } },
    ];
    expect(checkLibsDeclareFiles(entries)).toEqual([]);
  });

  it('flags a non-private lib missing a files array', () => {
    const entries = [{ dir: 'packages/lib.audit-logs', pkg: { name: 'x' } }];
    const failures = checkLibsDeclareFiles(entries);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('[packages/lib.audit-logs/package.json]');
    expect(failures[0]).toContain("missing a 'files' array");
  });

  it('does not flag a private lib for missing files', () => {
    const entries = [{ dir: 'packages/lib.internal', pkg: { private: true } }];
    expect(checkLibsDeclareFiles(entries)).toEqual([]);
  });
});

describe('checkTestingLibraryReactNeedsReactDom (ADS-1222)', () => {
  it('passes when a package declaring @testing-library/react also declares react-dom', () => {
    const entries = [
      {
        dir: 'packages/lib.auth',
        pkg: {
          devDependencies: { '@testing-library/react': '^16.3.2', 'react-dom': '^19.0.0' },
        },
      },
    ];
    expect(checkTestingLibraryReactNeedsReactDom(entries)).toEqual([]);
  });

  it('flags a package that depends on @testing-library/react but not react-dom', () => {
    const entries = [
      {
        dir: 'packages/lib.moderation',
        pkg: { devDependencies: { '@testing-library/react': '^16.3.2' } },
      },
    ];
    const failures = checkTestingLibraryReactNeedsReactDom(entries);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('[packages/lib.moderation/package.json]');
    expect(failures[0]).toContain("does not declare 'react-dom'");
  });

  it('ignores packages that do not use @testing-library/react at all', () => {
    const entries = [{ dir: 'packages/lib.types', pkg: { devDependencies: {} } }];
    expect(checkTestingLibraryReactNeedsReactDom(entries)).toEqual([]);
  });

  it('finds react-dom declared in either dependencies or devDependencies', () => {
    const entries = [
      {
        dir: 'apps/admin',
        pkg: {
          dependencies: { 'react-dom': '^19.0.0' },
          devDependencies: { '@testing-library/react': '^16.3.2' },
        },
      },
    ];
    expect(checkTestingLibraryReactNeedsReactDom(entries)).toEqual([]);
  });
});

describe('checkBuildToolVersionSkew (ADS-1373)', () => {
  const root = {
    dir: '.',
    pkg: { devDependencies: { vitest: '^4.1.11', '@vitest/coverage-v8': '^4.1.11' } },
  };

  it('passes when vite and the vitest trio each use a single range workspace-wide', () => {
    const entries = [
      root,
      {
        dir: 'apps/admin',
        pkg: { devDependencies: { vite: '^8.0.16', vitest: '^4.1.11', '@vitest/ui': '^4.1.11' } },
      },
      { dir: 'packages/lib.components', pkg: { devDependencies: { vite: '^8.0.16' } } },
    ];
    expect(checkBuildToolVersionSkew(entries)).toEqual([]);
  });

  it('flags a vite range that differs between packages and names both sides', () => {
    const entries = [
      { dir: 'apps/admin', pkg: { devDependencies: { vite: '^8.0.16' } } },
      { dir: 'apps/client', pkg: { devDependencies: { vite: '^8.0.16' } } },
      { dir: 'packages/lib.components', pkg: { devDependencies: { vite: '^8.0.14' } } },
    ];
    const failures = checkBuildToolVersionSkew(entries);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('vite declared with 2 different ranges');
    expect(failures[0]).toContain('^8.0.14 in packages/lib.components (vite)');
    expect(failures[0]).toContain('^8.0.16 in apps/admin (vite), apps/client (vite)');
  });

  it('flags @vitest/ui trailing the vitest floor, even inside one package', () => {
    const entries = [
      {
        dir: 'apps/client',
        pkg: { devDependencies: { vitest: '^4.1.11', '@vitest/ui': '^4.1.9' } },
      },
    ];
    const failures = checkBuildToolVersionSkew(entries);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('vitest / @vitest/coverage-v8 / @vitest/ui');
    expect(failures[0]).toContain('^4.1.9 in apps/client (@vitest/ui)');
    expect(failures[0]).toContain('^4.1.11 in apps/client (vitest)');
  });

  it('flags vitest drifting between the root and a package', () => {
    const entries = [
      root,
      { dir: 'packages/test-utils', pkg: { dependencies: { vitest: '^4.1.9' } } },
    ];
    expect(checkBuildToolVersionSkew(entries)).toHaveLength(1);
  });

  it('reports vite and vitest skew as separate findings', () => {
    const entries = [
      { dir: 'apps/admin', pkg: { devDependencies: { vite: '^8.0.16', vitest: '^4.1.11' } } },
      { dir: 'apps/rescue', pkg: { devDependencies: { vite: '^8.0.14', vitest: '^4.1.9' } } },
    ];
    expect(checkBuildToolVersionSkew(entries)).toHaveLength(2);
  });

  it('ignores packages that declare none of the tracked tools', () => {
    const entries = [{ dir: 'services/auth', pkg: { dependencies: { pg: '^8.22.0' } } }];
    expect(checkBuildToolVersionSkew(entries)).toEqual([]);
  });
});

describe('CI node_modules cache path guard (ADS-1135)', () => {
  it('parses the top-level workspace globs from pnpm-workspace.yaml', () => {
    const yaml = [
      'packages:',
      "  - 'apps/*'",
      "  - 'packages/*'",
      "  - 'services/*'",
      "  - 'e2e'",
      '',
      'onlyBuiltDependencies:',
      '  - esbuild',
    ].join('\n');
    expect(parseWorkspaceGlobs(yaml)).toEqual(['apps/*', 'packages/*', 'services/*', 'e2e']);
  });

  it('returns an empty list when there is no packages: key', () => {
    expect(parseWorkspaceGlobs('onlyBuiltDependencies:\n  - esbuild\n')).toEqual([]);
  });

  it('derives the expected cache paths (root + one node_modules per glob)', () => {
    expect(computeExpectedCachePaths(['apps/*', 'e2e'])).toEqual([
      'node_modules',
      'apps/*/node_modules',
      'e2e/node_modules',
    ]);
  });

  it('parses the node-modules-cache step path: block', () => {
    const action = [
      'runs:',
      '  steps:',
      '    - uses: actions/cache@v6',
      '      id: node-modules-cache',
      '      with:',
      '        path: |',
      '          node_modules',
      '          apps/*/node_modules',
      '          packages/*/node_modules',
      '        key: nm-${{ hashFiles("pnpm-lock.yaml") }}',
    ].join('\n');
    expect(parseSetupWorkspaceCachePaths(action)).toEqual([
      'node_modules',
      'apps/*/node_modules',
      'packages/*/node_modules',
    ]);
  });

  it('returns null when the node-modules-cache step is absent', () => {
    expect(parseSetupWorkspaceCachePaths('runs:\n  steps:\n    - run: echo hi\n')).toBeNull();
  });
});

describe('.vscode/settings.json vitest.maximumConfigs guard (ADS-1348)', () => {
  describe('parseMaximumConfigs', () => {
    it('extracts the numeric value alongside JSONC comments', () => {
      const settings = [
        '{',
        '  // ADS-986: raised so the Vitest extension does not drop projects.',
        '  "vitest.maximumConfigs": 64,',
        '  "eslint.workingDirectories": [{ "pattern": "apps/*" }]',
        '}',
      ].join('\n');
      expect(parseMaximumConfigs(settings)).toBe(64);
    });

    it('returns null when the setting is absent', () => {
      expect(parseMaximumConfigs('{\n  "editor.formatOnSave": true\n}\n')).toBeNull();
    });
  });

  describe('checkMaximumConfigsDrift', () => {
    it('passes when maximumConfigs is at or above the real project count', () => {
      expect(checkMaximumConfigsDrift(64, 50)).toEqual([]);
      expect(checkMaximumConfigsDrift(50, 50)).toEqual([]);
    });

    it('fails when maximumConfigs is below the real project count', () => {
      // Regression case: this is exactly the drift ADS-1348 found — packages/*
      // grew from 34 to 36 (a real total of 50) while maximumConfigs stayed at 48.
      const failures = checkMaximumConfigsDrift(48, 50);
      expect(failures).toHaveLength(1);
      expect(failures[0]).toContain("'vitest.maximumConfigs' is 48");
      expect(failures[0]).toContain('below the real Vitest project count of 50');
    });

    it('fails with a clear message when the setting cannot be found at all', () => {
      expect(checkMaximumConfigsDrift(null, 50)).toEqual([
        "[.vscode/settings.json] could not find a numeric 'vitest.maximumConfigs' setting (ADS-1348).",
      ]);
    });
  });
});

describe('checkScriptBodyDrift (#1740)', () => {
  const canonical = {
    test: 'vitest run',
    lint: 'eslint .',
  };

  it('accepts the lib type-check body that runs tsconfig.typecheck.json', () => {
    expect(
      checkScriptBodyDrift('lib.api', {
        ...canonical,
        'type-check': 'tsc --noEmit -p tsconfig.typecheck.json',
      })
    ).toEqual([]);
  });

  it('accepts the plain app type-check body', () => {
    expect(
      checkScriptBodyDrift('app.admin', { ...canonical, 'type-check': 'tsc --noEmit' })
    ).toEqual([]);
  });

  it('warns on a type-check body that is neither accepted form', () => {
    expect(checkScriptBodyDrift('lib.bad', { ...canonical, 'type-check': 'tsc' })).toEqual([
      {
        workspace: 'lib.bad',
        script: 'type-check',
        actual: 'tsc',
        expected: ['tsc --noEmit', 'tsc --noEmit -p tsconfig.typecheck.json'],
      },
    ]);
  });
});
