import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function readPkg(relDir) {
  return JSON.parse(readFileSync(join(ROOT, relDir, 'package.json'), 'utf8'));
}

// ADS-1282: bare `pnpm test` used to fan into the e2e Playwright suite via
// `turbo run test` (every workspace member with a `test` script, e2e
// included), which hangs/fails on a clean checkout with no browsers or
// running stack. The root `test` script must exclude e2e; `test:e2e` stays
// the deliberate way to run Playwright.
describe('root `pnpm test` script (ADS-1282)', () => {
  it('excludes the e2e package so a clean local run never launches Playwright', () => {
    const rootPkg = readPkg('.');
    expect(rootPkg.scripts.test).toContain('!@adopt-dont-shop/e2e');
  });

  it('excludes the e2e package from `pnpm test:changed` too, so Playwright never gets `--changed`', () => {
    const rootPkg = readPkg('.');
    expect(rootPkg.scripts['test:changed']).toBe(
      'turbo run test --filter=!@adopt-dont-shop/e2e -- --changed'
    );
  });

  it('keeps `pnpm test:e2e` targeting the e2e package', () => {
    const rootPkg = readPkg('.');
    expect(rootPkg.scripts['test:e2e']).toContain('@adopt-dont-shop/e2e');
  });

  it('the e2e package name matches the filter excluded above', () => {
    const e2ePkg = readPkg('e2e');
    expect(e2ePkg.name).toBe('@adopt-dont-shop/e2e');
  });
});

// On Windows pnpm runs scripts through cmd.exe, which does not strip single
// quotes: `--filter='@adopt-dont-shop/lib.*'` reaches turbo with the quotes
// intact, matches zero packages, and exits 0. `pnpm build:libs` (and so
// `pnpm bootstrap`) silently built nothing.
describe('root script --filter values', () => {
  it('are never single-quoted, so they match packages under cmd.exe too', () => {
    const rootPkg = readPkg('.');
    const quoted = Object.entries(rootPkg.scripts)
      .filter(([, cmd]) => cmd.includes("--filter='"))
      .map(([name]) => name);
    expect(quoted).toEqual([]);
  });
});

// The apps and services sit behind compose profiles (client, admin, rescue,
// services, full). `compose down` without a profile only removes the services
// that have none (database, redis, nats), so `docker:reset` deleted the
// database volume while every app and service kept running against it, and
// the next `docker:dev:detach` reused those containers without migrating.
describe('docker:down and docker:reset', () => {
  it.each(['docker:down', 'docker:reset'])('%s removes the containers of every profile', name => {
    const rootPkg = readPkg('.');
    expect(rootPkg.scripts[name]).toContain('--profile "*" down');
  });

  it('docker:reset also removes the volumes', () => {
    const rootPkg = readPkg('.');
    expect(rootPkg.scripts['docker:reset']).toMatch(/ down -v$/);
  });
});
