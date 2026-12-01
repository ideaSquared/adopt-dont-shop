#!/usr/bin/env node
/**
 * pnpm catalog + engines.node consistency guard (ADS-1415, ADS-1435, ADS-1434).
 *
 * Cross-cutting deps are declared once under `catalog:` in pnpm-workspace.yaml and referenced as
 * `catalog:` from each workspace. Hand-pinned ranges drifted (typescript `^6.0.0` vs `^6.0.3`), so this
 * guard fails when a workspace declares a literal range for a catalog-managed dependency in
 * `dependencies`, `devDependencies` or `optionalDependencies`. `peerDependencies` are exempt: a peer
 * range states which versions a published lib supports (often wider than the version the repo builds
 * with), not a pin.
 *
 * It also fails when a workspace's `engines.node` differs from the root package.json, which is the
 * single source of truth for the supported Node range.
 *
 * Dependency-free on purpose: CI runs this guard without node_modules.
 */
import { existsSync, readdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

import { parsePnpmWorkspaceMaps } from './pnpm-settings.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// `peerDependencies` is deliberately absent: peers state supported ranges, several are multi-major
// (`^18 || ^19`), and one catalog entry would collapse them and drop React 18 support.
const PINNED_SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies'];

export const readDefaultCatalog = yamlText =>
  new Set(Object.keys(parsePnpmWorkspaceMaps(yamlText).catalog ?? {}));

export const findLiteralCatalogPins = (pkg, catalogNames) =>
  PINNED_SECTIONS.flatMap(section =>
    Object.entries(pkg[section] ?? {})
      .filter(([name, range]) => catalogNames.has(name) && range !== 'catalog:')
      .map(([name, range]) => ({ section, name, range }))
  );

export const findEnginesMismatch = (pkg, expected) => {
  const actual = pkg.engines?.node;
  return actual === expected ? null : { actual, expected };
};

const readPackage = (root, dir) =>
  JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'));

export const listWorkspacePackageDirs = root => {
  const yamlText = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  const packagesBlock = yamlText.split(/^\S.*$/m)[1] ?? '';
  const globs = [...packagesBlock.matchAll(/^\s+-\s+['"]?([^'"\s#]+)['"]?\s*$/gm)].map(m => m[1]);
  const dirs = globs.flatMap(glob =>
    glob.endsWith('/*')
      ? readdirSync(join(root, glob.slice(0, -2)), { withFileTypes: true })
          .filter(entry => entry.isDirectory())
          .map(entry => `${glob.slice(0, -2)}/${entry.name}`)
      : [glob]
  );
  return ['.', ...dirs].filter(dir => existsSync(join(root, dir, 'package.json')));
};

export const collectViolations = root => {
  const catalogNames = readDefaultCatalog(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8'));
  const expectedNode = readPackage(root, '.').engines?.node;
  const packages = listWorkspacePackageDirs(root).map(dir => ({
    dir,
    pkg: readPackage(root, dir),
  }));
  return {
    pins: packages.flatMap(({ dir, pkg }) =>
      findLiteralCatalogPins(pkg, catalogNames).map(pin => ({ dir, ...pin }))
    ),
    engines: packages.flatMap(({ dir, pkg }) => {
      const mismatch = findEnginesMismatch(pkg, expectedNode);
      return mismatch ? [{ dir, ...mismatch }] : [];
    }),
  };
};

function main() {
  const { pins, engines } = collectViolations(ROOT);
  if (pins.length === 0 && engines.length === 0) {
    console.log('OK — catalog-managed deps use catalog: and engines.node matches the root.');
    return;
  }
  if (pins.length > 0) {
    console.error(
      'Catalog check failed (ADS-1415): literal range for a catalog-managed dependency:'
    );
    for (const { dir, section, name, range } of pins) {
      console.error(`  - ${dir}/package.json ${section}.${name} is '${range}', use 'catalog:'.`);
    }
    console.error('');
    console.error(
      'Declare the range once under `catalog:` in pnpm-workspace.yaml and reference it.'
    );
    console.error('');
  }
  if (engines.length > 0) {
    console.error('engines.node check failed (ADS-1434): differs from the root package.json:');
    for (const { dir, actual, expected } of engines) {
      console.error(
        `  - ${dir}/package.json engines.node is ${JSON.stringify(actual)}, expected '${expected}'.`
      );
    }
  }
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
