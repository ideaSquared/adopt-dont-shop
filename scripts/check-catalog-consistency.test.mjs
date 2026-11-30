import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  collectViolations,
  findEnginesMismatch,
  findLiteralCatalogPins,
  listWorkspacePackageDirs,
  readDefaultCatalog,
} from './check-catalog-consistency.mjs';

const CATALOG = new Set(['typescript', 'react', 'react-dom']);

describe('findLiteralCatalogPins', () => {
  it('returns nothing when catalog-managed deps use the catalog protocol', () => {
    const pkg = {
      dependencies: { react: 'catalog:' },
      devDependencies: { typescript: 'catalog:' },
    };
    expect(findLiteralCatalogPins(pkg, CATALOG)).toEqual([]);
  });

  it('flags a literal range for a catalog-managed dependency', () => {
    const pkg = { devDependencies: { typescript: '^6.0.0' } };
    expect(findLiteralCatalogPins(pkg, CATALOG)).toEqual([
      { section: 'devDependencies', name: 'typescript', range: '^6.0.0' },
    ]);
  });

  it('checks dependencies, devDependencies and optionalDependencies', () => {
    const pkg = {
      dependencies: { react: '^19.3.1' },
      devDependencies: { 'react-dom': '^19.3.1' },
      optionalDependencies: { typescript: '^6.0.3' },
    };
    expect(findLiteralCatalogPins(pkg, CATALOG).map(pin => pin.section)).toEqual([
      'dependencies',
      'devDependencies',
      'optionalDependencies',
    ]);
  });

  it('allows a literal peerDependencies range, which declares compatibility rather than a pin', () => {
    const pkg = { peerDependencies: { react: '^18.0.0 || ^19.0.0' } };
    expect(findLiteralCatalogPins(pkg, CATALOG)).toEqual([]);
  });

  it('ignores deps that are not catalog-managed', () => {
    const pkg = { dependencies: { pg: '^8.20.0' } };
    expect(findLiteralCatalogPins(pkg, CATALOG)).toEqual([]);
  });

  it('flags a named catalog reference, which is not the default catalog', () => {
    const pkg = { dependencies: { react: 'catalog:react18' } };
    expect(findLiteralCatalogPins(pkg, CATALOG)).toHaveLength(1);
  });

  it('copes with a package.json that declares no dependency sections', () => {
    expect(findLiteralCatalogPins({}, CATALOG)).toEqual([]);
  });
});

describe('findEnginesMismatch', () => {
  it('accepts the expected range', () => {
    expect(findEnginesMismatch({ engines: { node: '>=24.0.0 <25.0.0' } }, '>=24.0.0 <25.0.0')).toBe(
      null
    );
  });

  it('reports a missing engines.node', () => {
    expect(findEnginesMismatch({}, '>=24.0.0 <25.0.0')).toEqual({
      actual: undefined,
      expected: '>=24.0.0 <25.0.0',
    });
  });

  it('reports a range that lacks the upper bound', () => {
    expect(findEnginesMismatch({ engines: { node: '>=24.0.0' } }, '>=24.0.0 <25.0.0')).toEqual({
      actual: '>=24.0.0',
      expected: '>=24.0.0 <25.0.0',
    });
  });
});

describe('readDefaultCatalog', () => {
  it('returns the names under the default catalog only', () => {
    const yaml = [
      'packages:',
      "  - 'apps/*'",
      '',
      'catalog:',
      "  'typescript': '^6.0.3'",
      '  react: ^19.3.1',
      '',
      'overrides:',
      "  'vite': '8.0.0'",
      '',
    ].join('\n');
    expect(readDefaultCatalog(yaml)).toEqual(new Set(['typescript', 'react']));
  });

  it('returns an empty set when there is no catalog', () => {
    expect(readDefaultCatalog("packages:\n  - 'apps/*'\n")).toEqual(new Set());
  });
});

describe('workspace discovery and violations', () => {
  let root;

  const writePackage = (dir, contents) => {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, 'package.json'), JSON.stringify(contents));
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'catalog-consistency-'));
    writeFileSync(
      join(root, 'pnpm-workspace.yaml'),
      [
        'packages:',
        "  - 'packages/*'",
        "  - 'e2e'",
        '',
        'catalog:',
        "  typescript: '^6.0.3'",
        '',
      ].join('\n')
    );
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('lists the root plus every directory matched by the workspace globs', () => {
    writePackage('.', { name: 'root' });
    writePackage('packages/a', { name: 'a' });
    writePackage('packages/b', { name: 'b' });
    writePackage('e2e', { name: 'e2e' });
    mkdirSync(join(root, 'packages', 'no-manifest'));
    expect(listWorkspacePackageDirs(root).sort()).toEqual(['.', 'e2e', 'packages/a', 'packages/b']);
  });

  it('is clean when every workspace uses the catalog and matches the root engines', () => {
    const engines = { node: '>=24.0.0 <25.0.0' };
    writePackage('.', { name: 'root', engines, devDependencies: { typescript: 'catalog:' } });
    writePackage('packages/a', { name: 'a', engines, devDependencies: { typescript: 'catalog:' } });
    expect(collectViolations(root)).toEqual({ pins: [], engines: [] });
  });

  it('reports a literal pin and an engines mismatch with the offending workspace', () => {
    writePackage('.', { name: 'root', engines: { node: '>=24.0.0 <25.0.0' } });
    writePackage('packages/a', {
      name: 'a',
      engines: { node: '>=24.0.0' },
      devDependencies: { typescript: '^6.0.0' },
    });
    const { pins, engines } = collectViolations(root);
    expect(pins).toEqual([
      { dir: 'packages/a', section: 'devDependencies', name: 'typescript', range: '^6.0.0' },
    ]);
    expect(engines).toEqual([
      { dir: 'packages/a', actual: '>=24.0.0', expected: '>=24.0.0 <25.0.0' },
    ]);
  });
});
