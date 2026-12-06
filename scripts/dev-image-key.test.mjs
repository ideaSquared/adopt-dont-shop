import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { devImageKey } from './dev-image-key.mjs';

const write = (root, path, content) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};

describe('devImageKey', () => {
  let root;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dev-image-key-'));
    write(root, 'Dockerfile.dev', 'FROM node');
    write(root, 'package.json', '{"name":"root"}');
    write(root, 'pnpm-lock.yaml', 'lockfileVersion: 9');
    write(root, 'pnpm-workspace.yaml', 'packages: []');
    write(root, '.npmrc', '');
    write(root, 'apps/client/package.json', '{"name":"client"}');
    write(root, 'packages/db/package.json', '{"name":"db"}');
    write(root, 'services/auth/package.json', '{"name":"auth"}');
    write(root, 'e2e/package.json', '{"name":"e2e"}');
    write(root, 'services/auth/src/index.ts', 'export {};');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('is a tag-safe hex string that is stable for the same inputs', () => {
    expect(devImageKey(root)).toMatch(/^[0-9a-f]{32}$/);
    expect(devImageKey(root)).toBe(devImageKey(root));
  });

  it('does not change when only source changes (the checkout is bind-mounted over the image)', () => {
    const before = devImageKey(root);
    write(root, 'services/auth/src/index.ts', 'export const changed = true;');
    write(root, 'README.md', 'docs');

    expect(devImageKey(root)).toBe(before);
  });

  it.each([
    ['the lockfile', 'pnpm-lock.yaml'],
    ['Dockerfile.dev', 'Dockerfile.dev'],
    ['the root manifest', 'package.json'],
    ['the workspace file', 'pnpm-workspace.yaml'],
    ['.npmrc', '.npmrc'],
    ['an app manifest', 'apps/client/package.json'],
    ['a package manifest', 'packages/db/package.json'],
    ['a service manifest', 'services/auth/package.json'],
    ['the e2e manifest', 'e2e/package.json'],
  ])('changes when %s changes', (_label, path) => {
    const before = devImageKey(root);
    write(root, path, 'changed');

    expect(devImageKey(root)).not.toBe(before);
  });

  it('changes when a workspace package is added', () => {
    const before = devImageKey(root);
    write(root, 'packages/new/package.json', '{"name":"db"}');

    expect(devImageKey(root)).not.toBe(before);
  });

  it('ignores workspace directories without a package.json', () => {
    const before = devImageKey(root);
    mkdirSync(join(root, 'packages/empty'));

    expect(devImageKey(root)).toBe(before);
  });
});
