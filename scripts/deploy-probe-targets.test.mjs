// The blackbox-public-endpoints probe target differs per environment. Each
// environment's targets are committed under observability/prometheus/targets/
// and scripts/deploy-probe-targets.sh copies the right one into place on the
// deploy host. These tests cover that script and keep the committed target
// files consistent with the blackbox modules and with what each environment
// may probe.
import { spawnSync } from 'child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const SCRIPT = join(import.meta.dirname, 'deploy-probe-targets.sh');
const TARGETS_DIR = 'observability/prometheus/targets';

const read = path => readFileSync(join(ROOT, path), 'utf8');

// The target files are tiny file_sd lists; pull out what the tests need
// without a YAML dependency.
const targetUrls = text => [...text.matchAll(/^\s*-\s+(https?:\/\/\S+)\s*$/gm)].map(m => m[1]);
const moduleLabels = text => [...text.matchAll(/^\s*module:\s*(\S+)\s*$/gm)].map(m => m[1]);
const blackboxModules = text => [...text.matchAll(/^ {2}([a-z0-9_]+):\s*$/gm)].map(m => m[1]);

describe('deploy-probe-targets.sh', () => {
  let dir;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'probe-targets-'));
    mkdirSync(join(dir, TARGETS_DIR), { recursive: true });
    cpSync(join(ROOT, TARGETS_DIR), join(dir, TARGETS_DIR), { recursive: true });
    rmSync(join(dir, TARGETS_DIR, 'active.yml'), { force: true });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const run = envName => spawnSync('bash', [SCRIPT, envName], { cwd: dir, encoding: 'utf8' });
  const active = () => readFileSync(join(dir, TARGETS_DIR, 'active.yml'), 'utf8');

  it.each(['staging', 'production'])('selects the %s targets', envName => {
    const res = run(envName);

    expect(res.status).toBe(0);
    expect(active()).toBe(read(`${TARGETS_DIR}/${envName}.yml`));
  });

  it('rewrites an existing active.yml in place, so a running bind mount sees the change', () => {
    run('production');
    const before = statSync(join(dir, TARGETS_DIR, 'active.yml')).ino;

    run('staging');

    expect(statSync(join(dir, TARGETS_DIR, 'active.yml')).ino).toBe(before);
    expect(active()).toBe(read(`${TARGETS_DIR}/staging.yml`));
  });

  it.each(['qa', '', '../staging'])(
    'warns and probes nothing for an unknown environment (%j)',
    envName => {
      const res = run(envName);

      expect(res.status).toBe(0);
      expect(res.stdout).toContain('::warning::');
      expect(active().trim()).toBe('[]');
    }
  );

  it('does not follow a path outside the targets directory', () => {
    writeFileSync(join(dir, 'observability', 'evil.yml'), '- targets: [https://example.com/]\n');

    run('../evil');

    expect(active().trim()).toBe('[]');
  });
});

describe('committed probe targets', () => {
  const files = readdirSync(join(ROOT, TARGETS_DIR)).filter(f => f.endsWith('.yml'));
  const modules = blackboxModules(read('observability/blackbox/blackbox.yml'));

  it('has a target file for every deploy environment and for dev', () => {
    expect(files).toEqual(expect.arrayContaining(['staging.yml', 'production.yml', 'dev.yml']));
  });

  it.each(files)('%s names only modules defined in blackbox.yml', file => {
    const used = moduleLabels(read(`${TARGETS_DIR}/${file}`));

    expect(used.filter(name => !modules.includes(name))).toEqual([]);
  });

  it('staging probes the path Cloudflare Access lets through, with a module that accepts its 401', () => {
    const text = read(`${TARGETS_DIR}/staging.yml`);

    expect(targetUrls(text)).toContain('https://staging-api.adoptdontshop.app/ops/v1/catalog');
    expect(moduleLabels(text)).toContain('http_reachable');
  });

  it("staging also probes the apex, the only host that shows the server's own certificate", () => {
    const text = read(`${TARGETS_DIR}/staging.yml`);

    expect(targetUrls(text)).toEqual([
      'https://staging-api.adoptdontshop.app/ops/v1/catalog',
      'https://adoptdontshop.app/',
    ]);
    expect(moduleLabels(text)).toEqual(['http_reachable', 'http_2xx']);
  });

  it('production requires a 2xx from the public host', () => {
    const text = read(`${TARGETS_DIR}/production.yml`);

    expect(targetUrls(text)).toEqual(['https://adoptdontshop.app/']);
    expect(moduleLabels(text)).toEqual(['http_2xx']);
  });

  it('dev probes no host at all', () => {
    expect(targetUrls(read(`${TARGETS_DIR}/dev.yml`))).toEqual([]);
  });

  it('the http_reachable module accepts only 200 and 401 and requires TLS', () => {
    const blackbox = read('observability/blackbox/blackbox.yml');
    const reachable = blackbox.slice(blackbox.indexOf('  http_reachable:'));

    expect(reachable).toMatch(/valid_status_codes:\s*\[200, 401\]/);
    expect(reachable).toMatch(/fail_if_not_ssl:\s*true/);
  });
});

describe('shipped observability config', () => {
  const listFiles = path =>
    readdirSync(join(ROOT, path), { withFileTypes: true }).flatMap(entry => {
      const child = join(path, entry.name);
      return entry.isDirectory() ? listFiles(child) : [child];
    });

  it('contains no REPLACE_WITH placeholder that would need a hand edit on the host', () => {
    const files = [...listFiles('observability'), ...listFiles('infra/prometheus/rules')];

    expect(files.filter(file => /REPLACE_WITH_/.test(read(file)))).toEqual([]);
  });

  it('prometheus.yml reads the probe targets from the file the compose files mount', () => {
    const prometheus = read('observability/prometheus/prometheus.yml');
    const mount = '/etc/prometheus/targets/public-endpoints.yml';

    expect(prometheus).toContain(mount);
    expect(read('docker-compose.observability.yml')).toContain(
      `./${TARGETS_DIR}/active.yml:${mount}:ro`
    );
    expect(read('docker-compose.yml')).toContain(`./${TARGETS_DIR}/dev.yml:${mount}:ro`);
  });

  it.each(['.github/workflows/deploy.yml', '.github/workflows/rollback.yml'])(
    '%s ships and runs the probe target selection',
    workflow => {
      const text = read(workflow);

      expect(text).toMatch(/source:\s*'[^']*scripts\/deploy-probe-targets\.sh[^']*'/);
      expect(text).toContain('scripts/deploy-probe-targets.sh "$ENV"');
    }
  );
});
