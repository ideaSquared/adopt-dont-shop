// The app containers learn the deployed release and environment at start-up,
// not at build time, so a reused image (scripts/image-keys.mjs) reports the
// deploy it is running in rather than the commit that first built it.
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import vm from 'vm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, 'app-runtime-config.sh');
const SHA = '0123456789abcdef0123456789abcdef01234567';

let dir;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'app-runtime-config-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const run = env => {
  const out = join(dir, 'runtime-config.js');
  execFileSync('sh', [SCRIPT], {
    env: { PATH: process.env.PATH, RUNTIME_CONFIG_PATH: out, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return readFileSync(out, 'utf8');
};

// What the browser ends up with after running the generated file.
const evaluate = source => {
  const window = {};
  vm.runInNewContext(source, { window });
  return window.__ADS_RUNTIME__;
};

describe('app-runtime-config.sh', () => {
  it('publishes the deployed commit SHA and environment to the page', () => {
    const config = evaluate(run({ SENTRY_RELEASE: SHA, DEPLOY_ENV: 'staging' }));

    expect(config).toEqual({ release: SHA, environment: 'staging' });
  });

  it('leaves out values that are unset', () => {
    expect(evaluate(run({}))).toEqual({ release: null, environment: null });
  });

  it('refuses anything that is not a git SHA or a known environment', () => {
    const config = evaluate(
      run({ SENTRY_RELEASE: '";alert(1);"', DEPLOY_ENV: '</script><script>alert(1)' })
    );

    expect(config).toEqual({ release: null, environment: null });
  });

  it('accepts a short SHA and the production environment', () => {
    const config = evaluate(run({ SENTRY_RELEASE: 'abc1234', DEPLOY_ENV: 'production' }));

    expect(config).toEqual({ release: 'abc1234', environment: 'production' });
  });

  it('does not stop the container when the file cannot be written', () => {
    expect(() =>
      execFileSync('sh', [SCRIPT], {
        env: {
          PATH: process.env.PATH,
          RUNTIME_CONFIG_PATH: join(dir, 'missing-dir', 'runtime-config.js'),
          SENTRY_RELEASE: SHA,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    ).not.toThrow();
  });
});
