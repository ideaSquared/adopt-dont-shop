// Alertmanager sends every critical/warning alert to ideasquared-bot with the
// alert_secret file as its bearer token. An empty file makes the bot answer 401
// and every alert is dropped, while the Watchdog keeps pinging the dead-man's
// switch. scripts/deploy-check-alert-secret.sh stops a production deploy that
// would ship that state, and warns on staging.
import { spawnSync } from 'child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, 'deploy-check-alert-secret.sh');
const OBSERVABILITY_OVERLAY = '-f docker-compose.observability.yml';

let dir;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'check-alert-secret-'));
  mkdirSync(join(dir, 'secrets'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const writeAlertSecret = value => writeFileSync(join(dir, 'secrets', 'alert_secret'), value);

const run = (environment, overlayArgs) =>
  spawnSync('bash', [SCRIPT, environment], {
    cwd: dir,
    env: { ...process.env, OVERLAY_ARGS: overlayArgs },
    encoding: 'utf8',
  });

describe('deploy-check-alert-secret.sh', () => {
  it('fails a production deploy with observability on and an empty alert secret', () => {
    writeAlertSecret('');

    const result = run('production', OBSERVABILITY_OVERLAY);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain('::error::');
    expect(result.stdout).toContain('ALERT_SECRET');
  });

  it('treats a whitespace-only alert secret as empty', () => {
    writeAlertSecret(' \n');

    expect(run('production', OBSERVABILITY_OVERLAY).status).toBe(1);
  });

  it('treats a missing alert secret file as empty', () => {
    expect(run('production', OBSERVABILITY_OVERLAY).status).toBe(1);
  });

  it('warns but passes on staging with observability on and an empty alert secret', () => {
    writeAlertSecret('');

    const result = run('staging', OBSERVABILITY_OVERLAY);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('::warning::');
    expect(result.stdout).toContain('ALERT_SECRET');
  });

  it('passes silently when the alert secret is set', () => {
    writeAlertSecret('shared-hmac-key');

    const result = run('production', OBSERVABILITY_OVERLAY);

    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain('::');
  });

  it('does not require the alert secret when observability is off', () => {
    writeAlertSecret('');

    const result = run('production', '');

    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain('::');
  });

  it('never prints the secret value', () => {
    writeAlertSecret('shared-hmac-key');

    const result = run('production', OBSERVABILITY_OVERLAY);

    expect(result.stdout + result.stderr).not.toContain('shared-hmac-key');
  });
});
