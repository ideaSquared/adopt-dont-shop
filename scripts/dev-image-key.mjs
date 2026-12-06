#!/usr/bin/env node
// Content key of the shared dev image's dependency install (Dockerfile.dev).
//
// Every container of the dev and e2e stacks bind-mounts the checkout over /app,
// so the only parts of the image a run uses are the ones the source cannot
// replace: the base layers and the baked node_modules. Those depend on
// Dockerfile.dev and on what it copies in before `pnpm install`, which is what
// this key hashes. Two commits with the same key can share one image.
//
// docker.yml publishes the image as `dev:deps-<key>`; the e2e-suite action
// pulls that tag instead of building the image in every E2E job.
//
//   node scripts/dev-image-key.mjs    print the key for this checkout

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Bumping this invalidates every key (forces a rebuild).
const KEY_VERSION = '1';
// Mirrors the COPY lines above `pnpm install` in Dockerfile.dev.
const ROOT_INPUTS = [
  'Dockerfile.dev',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.npmrc',
  'e2e/package.json',
];
const WORKSPACE_DIRS = ['apps', 'packages', 'services'];

const workspaceManifests = root =>
  WORKSPACE_DIRS.flatMap(dir =>
    readdirSync(join(root, dir), { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => `${dir}/${entry.name}/package.json`)
      .filter(path => existsSync(join(root, path)))
  );

export const devImageKey = root => {
  const hash = createHash('sha256').update(`v${KEY_VERSION}\n`);
  [...ROOT_INPUTS, ...workspaceManifests(root)].sort().forEach(path => {
    hash
      .update(`path ${path}\n`)
      .update(readFileSync(join(root, path)))
      .update('\n');
  });
  return hash.digest('hex').slice(0, 32);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.stdout.write(`${devImageKey(join(dirname(fileURLToPath(import.meta.url)), '..'))}\n`);
}
