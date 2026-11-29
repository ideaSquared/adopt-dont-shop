import { spawnSync } from 'child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPTS = import.meta.dirname;
const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const DEPLOYED_AT = 1_800_000_000;
const MINUTE = 60;

// pets <- auth <- gateway <- app-client; audit stands alone.
const TIERS = 'service-audit service-pets|service-auth|service-gateway|app-client';
const CALLERS = [
  'app-client=',
  'service-audit=app-client,service-gateway',
  'service-auth=app-client,service-gateway',
  'service-gateway=app-client',
  'service-pets=app-client,service-auth,service-gateway',
].join(';');
const IMAGES = ['service-audit', 'service-pets', 'service-auth', 'service-gateway', 'app-client'];
const keyFor = image => `${image.toUpperCase().replace(/-/g, '_')}_TAG`;
const PREVIOUS = IMAGES.map(i => `${keyFor(i)}=${OLD}`).join(',');

const UNHEALTHY = 'running unhealthy 0';

let dir;

// A fake docker. Each container's `docker inspect` line ("<status> <health>
// <restarts>") is read from health/<svc>, default "running healthy 0"; a
// file in missing/ means the service has no container. `compose up` records
// the tag the service now runs (from .env, as compose would) and gives it a
// fresh, healthy container. Every call is appended to calls.log.
const FAKE_DOCKER = `#!/usr/bin/env bash
echo "$*" >> "$WORK/calls.log"
line() { cat "$WORK/health/$1" 2>/dev/null || echo "running healthy 0"; }
[ "$1" = compose ] || {
  svc="\${@: -1}"; svc="\${svc#cid-}"
  case "$*" in
    *RestartCount*) line "$svc" ;;
    *) set -- $(line "$svc"); [ "$2" = none ] && echo "$1" || echo "$2" ;;
  esac
  exit 0
}
shift
while [ $# -gt 0 ]; do
  case "$1" in -f|--env-file) shift 2 ;; *) break ;; esac
done
cmd="$1"; shift
tag_of() {
  key="$(printf '%s' "$1" | tr 'a-z-' 'A-Z_')_TAG"
  v="$(grep -E "^$key=" .env | tail -n1 | cut -d= -f2-)"
  [ -n "$v" ] || v="$(grep -E '^DEPLOY_SHA=' .env | cut -d= -f2-)"
  printf '%s' "$v"
}
case "$cmd" in
  up)
    for svc in "$@"; do
      case "$svc" in -d|--no-deps) continue ;; esac
      tag_of "$svc" > "$WORK/state/$svc"
      rm -f "$WORK/health/$svc"
      echo "ran $svc $(tag_of "$svc")" >> "$WORK/calls.log"
    done ;;
  ps) svc="\${@: -1}"; [ -e "$WORK/missing/$svc" ] || echo "cid-$svc" ;;
  exec) set -- $(line "$2"); [ "$1" = running ] && [ "$2" != unhealthy ] ;;
esac
`;

const FAKE_DATE = `#!/usr/bin/env bash
[ "$1" = +%s ] && { echo "$FAKE_NOW"; exit 0; }
exec /usr/bin/env -u FAKE_NOW date "$@"
`;

const FAKE_SEND_ALERT = `#!/usr/bin/env bash
printf '%s|%s|%s\\n' "$1" "$2" "$4" >> "$WORK/alerts.log"
`;

// The watchdog runs from /opt/ads/<env> and names the env after that
// directory; here that is opt/staging. The fake docker's files stay at the root.
const host = path => join('opt', 'staging', path);

const write = (path, content, mode) => {
  writeFileSync(join(dir, path), content);
  if (mode) chmodSync(join(dir, path), mode);
};

const read = path => (existsSync(join(dir, path)) ? readFileSync(join(dir, path), 'utf8') : '');

// The host as deploy-rollout.sh leaves it after deploying `changed`: .env
// pins NEW, unchanged images stay on OLD, and .deploy_record describes it.
const deployed = ({ changed, runId = 'run-1', env = [] }) => {
  const kept = IMAGES.filter(i => !changed.includes(i)).map(i => `${keyFor(i)}=${OLD}`);
  write(host('.env'), [`DEPLOY_SHA=${NEW}`, ...kept, ...env, ''].join('\n'));
  write(
    host('.deploy_record'),
    [
      `DEPLOYED_AT=${DEPLOYED_AT}`,
      `RUN_ID=${runId}`,
      `SHA=${NEW}`,
      `CHANGED=${changed.join(' ')}`,
      `PREVIOUS=${PREVIOUS}`,
      `DEPLOY_CALLERS=${CALLERS}`,
      `DEPLOY_TIERS=${TIERS}`,
      'COMPOSE_FILE=docker-compose.prod.yml',
      'OVERLAY_ARGS=',
      '',
    ].join('\n')
  );
  IMAGES.forEach(i => write(`state/${i}`, changed.includes(i) ? NEW : OLD));
};

// One watchdog pass, `at` seconds after the deploy, with these containers'
// `docker inspect` lines.
const pass = ({ at, health = {}, missing = [] }) => {
  rmSync(join(dir, 'health'), { recursive: true, force: true });
  mkdirSync(join(dir, 'health'));
  Object.entries(health).forEach(([svc, line]) => write(`health/${svc}`, line));
  missing.forEach(svc => write(`missing/${svc}`, ''));
  write('calls.log', '');
  const result = spawnSync('bash', [join(dir, 'scripts', 'deploy-watchdog.sh')], {
    cwd: join(dir, 'opt', 'staging'),
    env: {
      ...process.env,
      PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
      WORK: dir,
      FAKE_NOW: String(DEPLOYED_AT + at),
      HEALTH_RETRIES: '1',
      HEALTH_INTERVAL: '0',
    },
    encoding: 'utf8',
  });
  const running = Object.fromEntries(IMAGES.map(i => [i, read(`state/${i}`).trim()]));
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    running,
    calls: read('calls.log'),
    alerts: read('alerts.log').trim().split('\n').filter(Boolean),
    env: read('.env'),
  };
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'deploy-watchdog-'));
  ['bin', 'state', 'missing', 'health', 'scripts', 'opt/staging/secrets'].forEach(d =>
    mkdirSync(join(dir, d), { recursive: true })
  );
  write('bin/docker', FAKE_DOCKER, 0o755);
  write('bin/date', FAKE_DATE, 0o755);
  [
    'deploy-watchdog.sh',
    'deploy-rollback-lib.sh',
    'deploy-pin-env.sh',
    'wait-for-services.sh',
  ].forEach(f => copyFileSync(join(SCRIPTS, f), join(dir, 'scripts', f)));
  write('scripts/send-alert.sh', FAKE_SEND_ALERT, 0o755);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const hostEnv = () => read(host('.env'));

describe('deploy-watchdog.sh', () => {
  it('rolls back a changed image that stays unhealthy past the grace period, within the window', () => {
    deployed({ changed: ['service-auth'] });

    const first = pass({ at: 5 * MINUTE, health: { 'service-auth': UNHEALTHY } });
    expect(first.running['service-auth']).toBe(NEW);

    const second = pass({ at: 7 * MINUTE, health: { 'service-auth': UNHEALTHY } });
    expect(second.status).toBe(0);
    expect(second.running['service-auth']).toBe(OLD);
    expect(hostEnv()).toContain(`SERVICE_AUTH_TAG=${OLD}`);
    expect(second.alerts).toEqual([
      'warning|Post-deploy watchdog rolled back service-auth on staging|ads-deploy-watchdog',
    ]);
  });

  it('waits out the grace period before acting', () => {
    deployed({ changed: ['service-auth'] });
    pass({ at: 5 * MINUTE, health: { 'service-auth': UNHEALTHY } });

    const r = pass({ at: 6 * MINUTE, health: { 'service-auth': UNHEALTHY } });
    expect(r.running['service-auth']).toBe(NEW);
    expect(r.calls).not.toContain(' up ');
    expect(r.alerts).toEqual([]);
  });

  it('starts the grace period again when the image recovers in between', () => {
    deployed({ changed: ['service-auth'] });
    pass({ at: 5 * MINUTE, health: { 'service-auth': UNHEALTHY } });
    pass({ at: 6 * MINUTE });

    const r = pass({ at: 7 * MINUTE, health: { 'service-auth': UNHEALTHY } });
    expect(r.running['service-auth']).toBe(NEW);
  });

  it('rolls back the changed callers of the failed image too', () => {
    deployed({ changed: ['service-pets', 'service-gateway', 'service-audit'] });
    pass({ at: 5 * MINUTE, health: { 'service-pets': UNHEALTHY } });

    const r = pass({ at: 7 * MINUTE, health: { 'service-pets': UNHEALTHY } });
    expect(r.running['service-pets']).toBe(OLD);
    expect(r.running['service-gateway']).toBe(OLD);
    expect(r.running['service-audit']).toBe(NEW);
    expect(r.alerts[0]).toContain('rolled back service-gateway,service-pets on staging');
  });

  it('counts a restart loop as unhealthy', () => {
    deployed({ changed: ['service-auth'] });
    pass({ at: 5 * MINUTE, health: { 'service-auth': 'running starting 3' } });

    const r = pass({ at: 7 * MINUTE, health: { 'service-auth': 'running starting 5' } });
    expect(r.running['service-auth']).toBe(OLD);
  });

  it('does nothing outside the window', () => {
    deployed({ changed: ['service-auth'] });
    pass({ at: 40 * MINUTE, health: { 'service-auth': UNHEALTHY } });

    const r = pass({ at: 45 * MINUTE, health: { 'service-auth': UNHEALTHY } });
    expect(r.running['service-auth']).toBe(NEW);
    expect(r.calls).toBe('');
    expect(r.alerts).toEqual([]);
  });

  it('takes the window and grace period from the host .env', () => {
    deployed({
      changed: ['service-auth'],
      env: ['WATCHDOG_WINDOW_SECONDS=600', 'WATCHDOG_GRACE_SECONDS=30'],
    });
    pass({ at: 5 * MINUTE, health: { 'service-auth': UNHEALTHY } });
    const inGrace = pass({ at: 5 * MINUTE + 31, health: { 'service-auth': UNHEALTHY } });
    expect(inGrace.running['service-auth']).toBe(OLD);

    deployed({
      changed: ['service-auth'],
      runId: 'run-2',
      env: ['WATCHDOG_WINDOW_SECONDS=600'],
    });
    const late = pass({ at: 11 * MINUTE, health: { 'service-auth': UNHEALTHY } });
    expect(late.calls).toBe('');
  });

  describe('when a shared dependency looks down', () => {
    it('alerts instead of rolling back when an image this deploy did not change is unhealthy too', () => {
      deployed({ changed: ['service-auth'] });
      const health = { 'service-auth': UNHEALTHY, 'service-audit': UNHEALTHY };
      pass({ at: 5 * MINUTE, health });

      const r = pass({ at: 8 * MINUTE, health });
      expect(r.running['service-auth']).toBe(NEW);
      expect(read('alerts.log')).toContain(
        'critical|Post-deploy watchdog on staging: shared dependency trouble, no rollback'
      );
    });

    it('alerts instead of rolling back when the database is unhealthy', () => {
      deployed({ changed: ['service-auth'] });
      const health = { 'service-auth': UNHEALTHY, database: UNHEALTHY };
      pass({ at: 5 * MINUTE, health });

      const r = pass({ at: 8 * MINUTE, health });
      expect(r.running['service-auth']).toBe(NEW);
      expect(r.alerts).toHaveLength(1);
    });

    it('alerts instead of rolling back when several changed images fail at once', () => {
      deployed({ changed: ['service-pets', 'service-auth', 'service-audit'] });
      const health = {
        'service-pets': UNHEALTHY,
        'service-auth': UNHEALTHY,
        'service-audit': UNHEALTHY,
      };
      pass({ at: 5 * MINUTE, health });

      const r = pass({ at: 8 * MINUTE, health });
      expect(r.calls).not.toContain(' up ');
      expect(r.alerts).toHaveLength(1);
    });

    it('alerts once, not on every pass', () => {
      deployed({ changed: ['service-auth'] });
      const health = { 'service-auth': UNHEALTHY, redis: UNHEALTHY };
      const last = [5, 6, 7, 8].map(m => pass({ at: m * MINUTE, health })).at(-1);
      expect(last.running['service-auth']).toBe(NEW);
      expect(read('alerts.log').trim().split('\n')).toEqual([
        'critical|Post-deploy watchdog on staging: shared dependency trouble, no rollback|ads-deploy-watchdog',
      ]);
    });

    it('ignores an infrastructure service the stack does not run', () => {
      deployed({ changed: ['service-auth'] });
      pass({ at: 5 * MINUTE, health: { 'service-auth': UNHEALTHY }, missing: ['nats'] });

      const r = pass({ at: 7 * MINUTE, health: { 'service-auth': UNHEALTHY }, missing: ['nats'] });
      expect(r.running['service-auth']).toBe(OLD);
    });
  });

  describe('acting at most once per deploy', () => {
    it('never rolls back the same deploy twice', () => {
      deployed({ changed: ['service-auth'] });
      pass({ at: 5 * MINUTE, health: { 'service-auth': UNHEALTHY } });
      pass({ at: 7 * MINUTE, health: { 'service-auth': UNHEALTHY } });

      const later = [8, 9, 12].map(m =>
        pass({ at: m * MINUTE, health: { 'service-auth': UNHEALTHY } })
      );
      later.forEach(r => expect(r.calls).not.toContain(' up '));
      expect(read('alerts.log').trim().split('\n')).toHaveLength(1);
    });

    it('watches the next deploy afresh', () => {
      deployed({ changed: ['service-auth'] });
      pass({ at: 5 * MINUTE, health: { 'service-auth': UNHEALTHY } });
      pass({ at: 7 * MINUTE, health: { 'service-auth': UNHEALTHY } });

      deployed({ changed: ['service-pets'], runId: 'run-2' });
      pass({ at: 5 * MINUTE, health: { 'service-pets': UNHEALTHY } });
      const r = pass({ at: 7 * MINUTE, health: { 'service-pets': UNHEALTHY } });
      expect(r.running['service-pets']).toBe(OLD);
    });

    it('ignores a record whose deploy .env no longer pins (a later deploy or rollback)', () => {
      deployed({ changed: ['service-auth'] });
      writeFileSync(join(dir, host('.env')), `DEPLOY_SHA=${'c'.repeat(40)}\n`);
      pass({ at: 5 * MINUTE, health: { 'service-auth': UNHEALTHY } });

      const r = pass({ at: 7 * MINUTE, health: { 'service-auth': UNHEALTHY } });
      expect(r.calls).toBe('');
    });

    it('does nothing with no deploy record', () => {
      const r = pass({ at: 5 * MINUTE, health: { 'service-auth': UNHEALTHY } });
      expect(r.status).toBe(0);
      expect(r.calls).toBe('');
    });
  });

  it('asks for a person when the image has no earlier version to roll back to', () => {
    deployed({ changed: ['service-auth'] });
    const record = read(host('.deploy_record')).replace(/^PREVIOUS=.*$/m, 'PREVIOUS=');
    writeFileSync(join(dir, host('.deploy_record')), record);
    pass({ at: 5 * MINUTE, health: { 'service-auth': UNHEALTHY } });

    const r = pass({ at: 7 * MINUTE, health: { 'service-auth': UNHEALTHY } });
    expect(r.status).toBe(1);
    expect(r.alerts).toEqual([
      'critical|Post-deploy rollback on staging needs a person|ads-deploy-watchdog',
    ]);
  });

  // The host has no checkout: deploy.yml copies an explicit file list.
  it('is shipped to the host by deploy.yml with every script it runs and its systemd units', () => {
    const workflow = readFileSync(
      join(SCRIPTS, '..', '.github', 'workflows', 'deploy.yml'),
      'utf8'
    );
    const copied = workflow
      .match(/source:\s*'([^']*docker-compose\.prod\.yml[^']*)'/)[1]
      .split(',');
    expect(copied).toEqual(
      expect.arrayContaining([
        'scripts/deploy-watchdog.sh',
        'scripts/deploy-rollback-lib.sh',
        'scripts/deploy-pin-env.sh',
        'scripts/wait-for-services.sh',
        'scripts/send-alert.sh',
        'infra/systemd',
      ])
    );
  });
});
