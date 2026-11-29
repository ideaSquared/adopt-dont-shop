import { spawnSync } from 'child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, 'deploy-rollout.sh');
const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);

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
const previous = IMAGES.map(i => `${i.toUpperCase().replace(/-/g, '_')}_TAG=${OLD}`).join(',');

let dir;

// A fake docker. `compose up` records the tag each service now runs (from
// .env, as compose would); a service listed in BAD fails its health check
// while it runs the new SHA. Every call is appended to calls.log.
const FAKE_DOCKER = `#!/usr/bin/env bash
echo "$*" >> "$WORK/calls.log"
[ "$1" = compose ] || {
  # docker inspect --format ... cid-<svc>
  svc="\${@: -1}"; svc="\${svc#cid-}"
  tag="$(cat "$WORK/state/$svc" 2>/dev/null)"
  case " $BAD " in *" $svc "*) [ "$tag" = "$NEW_SHA" ] && { echo unhealthy; exit 0; } ;; esac
  echo healthy; exit 0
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
  config) printf '%s\\n' database $ALL_IMAGES ;;
  up)
    for svc in "$@"; do
      case "$svc" in -d|--no-deps) continue ;; esac
      tag_of "$svc" > "$WORK/state/$svc"
      echo "ran $svc $(tag_of "$svc")" >> "$WORK/calls.log"
    done ;;
  ps) echo "cid-\${@: -1}" ;;
  exec)
    svc="$2"
    case "$*" in *health/ready*) ;; *) echo 400; exit 0 ;; esac
    tag="$(cat "$WORK/state/$svc" 2>/dev/null)"
    case " $BAD " in *" $svc "*) [ "$tag" = "$NEW_SHA" ] && exit 1 ;; esac
    case " $ALWAYS_BAD " in *" $svc "*) exit 1 ;; esac
    exit 0 ;;
esac
exit 0
`;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'deploy-rollout-'));
  spawnSync('mkdir', ['-p', join(dir, 'bin'), join(dir, 'state'), join(dir, 'scripts')]);
  writeFileSync(join(dir, 'bin', 'docker'), FAKE_DOCKER);
  chmodSync(join(dir, 'bin', 'docker'), 0o755);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// .env as deploy-pin-env.sh leaves it: DEPLOY_SHA=NEW, unchanged images kept on OLD.
const deploy = ({ changed, bad = '', alwaysBad = '', staleRecord = false }) => {
  if (staleRecord) writeFileSync(join(dir, '.deploy_record'), 'SHA=stale\n');
  const kept = IMAGES.filter(i => !changed.includes(i)).map(
    i => `${i.toUpperCase().replace(/-/g, '_')}_TAG=${OLD}`
  );
  writeFileSync(join(dir, '.env'), [`DEPLOY_SHA=${NEW}`, ...kept, ''].join('\n'));
  const result = spawnSync('bash', [SCRIPT], {
    cwd: dir,
    env: {
      ...process.env,
      PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
      WORK: dir,
      NEW_SHA: NEW,
      BAD: bad,
      ALWAYS_BAD: alwaysBad,
      ALL_IMAGES: IMAGES.join(' '),
      COMPOSE_FILE: 'docker-compose.prod.yml',
      OVERLAY_ARGS: '',
      SHA: NEW,
      ENV: 'staging',
      DEPLOY_TIERS: TIERS,
      DEPLOY_CALLERS: CALLERS,
      CHANGED: changed.join(' '),
      PREVIOUS: previous,
      RUN_ID: 'run-1',
      HEALTH_RETRIES: '1',
      HEALTH_INTERVAL: '0',
    },
    encoding: 'utf8',
  });
  const running = Object.fromEntries(
    IMAGES.map(i => {
      try {
        return [i, readFileSync(join(dir, 'state', i), 'utf8').trim()];
      } catch {
        return [i, undefined];
      }
    })
  );
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    running,
    outcome: readFileSync(join(dir, '.deploy_outcome'), 'utf8').trim(),
    record: (() => {
      try {
        return readFileSync(join(dir, '.deploy_record'), 'utf8');
      } catch {
        return undefined;
      }
    })(),
    calls: readFileSync(join(dir, 'calls.log'), 'utf8'),
  };
};

describe('deploy-rollout.sh', () => {
  it('ships a changed service on its own and leaves the rest running their old images', () => {
    const r = deploy({ changed: ['service-pets'] });
    expect(r.status).toBe(0);
    expect(r.outcome).toBe('run-1 success');
    expect(r.running['service-pets']).toBe(NEW);
    expect(r.running['service-auth']).toBe(OLD);
    expect(readFileSync(join(dir, '.last_sha'), 'utf8').trim()).toBe(NEW);
  });

  it('ships servers before the services that call them', () => {
    const r = deploy({ changed: ['service-pets', 'service-auth', 'service-gateway'] });
    const ups = r.calls
      .split('\n')
      .filter(l => / up -d --no-deps service-/.test(l))
      .map(l => l.slice(l.indexOf('--no-deps') + 10));
    expect(ups.slice(0, 3)).toEqual([
      'service-audit service-pets',
      'service-auth',
      'service-gateway',
    ]);
  });

  it('rolls back a failed service together with the callers that changed with it', () => {
    const r = deploy({
      changed: ['service-pets', 'service-auth', 'service-audit'],
      bad: 'service-pets',
    });
    expect(r.status).toBe(1);
    expect(r.running['service-pets']).toBe(OLD);
    expect(r.running['service-auth']).toBe(OLD);
    expect(r.outcome).toBe('run-1 rolled_back service-auth,service-pets');
  });

  it('keeps independent changes that were healthy', () => {
    const r = deploy({
      changed: ['service-pets', 'service-auth', 'service-audit'],
      bad: 'service-pets',
    });
    expect(r.running['service-audit']).toBe(NEW);
  });

  it('never starts a caller on the new version once its server was rolled back', () => {
    const r = deploy({ changed: ['service-pets', 'service-gateway'], bad: 'service-pets' });
    expect(r.running['service-gateway']).toBe(OLD);
    expect(r.calls).not.toContain(`ran service-gateway ${NEW}`);
  });

  it('rolls back only the failed image when nothing that calls it changed', () => {
    const r = deploy({ changed: ['service-auth', 'service-audit'], bad: 'service-auth' });
    expect(r.outcome).toBe('run-1 rolled_back service-auth');
    expect(r.running['service-audit']).toBe(NEW);
  });

  it('rolls back a frontend whose health check fails', () => {
    const r = deploy({ changed: ['app-client'], bad: 'app-client' });
    expect(r.running['app-client']).toBe(OLD);
    expect(r.outcome).toBe('run-1 rolled_back app-client');
  });

  it('asks for a person when an unchanged image is unhealthy (there is nothing to roll back)', () => {
    const r = deploy({ changed: ['service-pets'], alwaysBad: 'service-audit' });
    expect(r.outcome).toBe('run-1 rollback_failed service-audit');
    expect(r.status).toBe(1);
  });

  describe('deploy record for the post-deploy watchdog', () => {
    const field = (record, key) =>
      record
        .split('\n')
        .find(l => l.startsWith(`${key}=`))
        ?.slice(key.length + 1);

    it('writes what the watchdog needs to roll back after a successful rollout', () => {
      const before = Math.floor(Date.now() / 1000);
      const r = deploy({ changed: ['service-pets', 'service-auth'] });
      expect(r.status).toBe(0);
      expect(Number(field(r.record, 'DEPLOYED_AT'))).toBeGreaterThanOrEqual(before);
      expect(field(r.record, 'RUN_ID')).toBe('run-1');
      expect(field(r.record, 'SHA')).toBe(NEW);
      expect(field(r.record, 'CHANGED')).toBe('service-pets service-auth');
      expect(field(r.record, 'PREVIOUS')).toBe(previous);
      expect(field(r.record, 'DEPLOY_CALLERS')).toBe(CALLERS);
      expect(field(r.record, 'DEPLOY_TIERS')).toBe(TIERS);
      expect(field(r.record, 'COMPOSE_FILE')).toBe('docker-compose.prod.yml');
    });

    it('drops an earlier record when a rollout does not succeed', () => {
      const r = deploy({ changed: ['service-pets'], bad: 'service-pets', staleRecord: true });
      expect(r.status).toBe(1);
      expect(r.record).toBeUndefined();
    });
  });
});
