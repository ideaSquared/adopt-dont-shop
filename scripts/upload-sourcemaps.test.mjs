import { execFileSync } from 'child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, 'upload-sourcemaps.sh');

let dir;
let secrets;
let calls;
let cli;

// A stand-in for sentry-cli: records each call's arguments and the auth token
// it was given, and fails the upload when FAIL_UPLOAD is set.
const writeStubCli = () => {
  writeFileSync(
    cli,
    [
      '#!/bin/sh',
      `printf '%s\\n' "token=$SENTRY_AUTH_TOKEN $*" >> "${calls}"`,
      'case " $* " in *" upload "*) [ -z "${FAIL_UPLOAD:-}" ] || exit 1 ;; esac',
      'exit 0',
    ].join('\n')
  );
  chmodSync(cli, 0o755);
};

const writeSecret = (name, value) => writeFileSync(join(secrets, name), value);

// Runs the script and returns its stdout and stderr together (the warnings go
// to stderr). Throws if the script exits non-zero.
const run = (env = {}) =>
  execFileSync('sh', ['-c', `sh "${SCRIPT}" /dist 2>&1`], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      SECRETS_DIR: secrets,
      SENTRY_CLI: cli,
      SENTRY_ORG: 'ideasquared',
      SENTRY_PROJECT: 'ads-staging',
      ...env,
    },
  });

const recordedCalls = () => {
  try {
    return readFileSync(calls, 'utf8').trim().split('\n');
  } catch {
    return [];
  }
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'upload-sourcemaps-'));
  secrets = join(dir, 'secrets');
  mkdirSync(secrets);
  calls = join(dir, 'calls');
  cli = join(dir, 'sentry-cli');
  writeStubCli();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('upload-sourcemaps.sh', () => {
  it('skips with a warning, and never calls sentry-cli, when there is no auth token', () => {
    const result = run();

    expect(result).toContain('WARNING');
    expect(result).toContain('skipping the source map upload');
    expect(recordedCalls()).toEqual([]);
  });

  it('skips when the org or project is missing', () => {
    writeSecret('sentry_auth', 'token-1');

    expect(run({ SENTRY_PROJECT: '' })).toContain('skipping the source map upload');
    expect(recordedCalls()).toEqual([]);
  });

  it('injects debug IDs, then uploads to the configured server with the Access headers', () => {
    writeSecret('sentry_auth', 'token-1\n');
    writeSecret('sentry_access_client_id', 'id-1.access\n');
    writeSecret('sentry_access_client_secret', 'secret-1\n');

    const out = run({ SENTRY_URL: 'https://glitchtip.example.com/' });

    expect(recordedCalls()).toEqual([
      'token=token-1 sourcemaps inject /dist',
      'token=token-1 --url https://glitchtip.example.com/ ' +
        '--header CF-Access-Client-Id:id-1.access --header CF-Access-Client-Secret:secret-1 ' +
        'sourcemaps upload --org ideasquared --project ads-staging /dist',
    ]);
    expect(out).not.toContain('secret-1');
    expect(out).not.toContain('token-1');
  });

  it('does not tie the upload to a release: debug IDs match frames to maps', () => {
    writeSecret('sentry_auth', 'token-1');

    run({ DEPLOY_SHA: 'abc123' });

    expect(recordedCalls().join('\n')).not.toContain('--release');
  });

  it('uploads without headers or a URL when neither is set (sentry-cli defaults)', () => {
    writeSecret('sentry_auth', 'token-1');

    run();

    expect(recordedCalls()[1]).toBe(
      'token=token-1 sourcemaps upload --org ideasquared --project ads-staging /dist'
    );
  });

  it('skips with a warning when only one half of the Access service token is set', () => {
    writeSecret('sentry_auth', 'token-1');
    writeSecret('sentry_access_client_id', 'id-1.access');

    const result = run();

    expect(result).toContain('Only one of the Cloudflare Access client id and secret is set');
    expect(recordedCalls()).toEqual([]);
  });

  it('warns but does not fail the image build when the upload fails', () => {
    writeSecret('sentry_auth', 'token-1');
    writeSecret('sentry_access_client_id', 'id-1.access');
    writeSecret('sentry_access_client_secret', 'secret-1');

    const result = run({ SENTRY_URL: 'https://glitchtip.example.com/', FAIL_UPLOAD: '1' });

    expect(result).toContain(
      'WARNING: The source map upload to https://glitchtip.example.com/ failed'
    );
    expect(result).not.toContain('secret-1');
    expect(result).not.toContain('token-1');
  });
});
