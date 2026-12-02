import { spawnSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { delimiter, join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, 'deploy-free-disk.sh');
const read = path => readFileSync(join(import.meta.dirname, '..', path), 'utf8');

let dir;

// A fake `docker` on PATH: logs each call and exits with FAKE_EXIT.
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'free-disk-'));
  writeFileSync(
    join(dir, 'docker'),
    ['#!/usr/bin/env bash', 'echo "$*" >> "$FAKE_DIR/calls"', 'exit "${FAKE_EXIT:-0}"'].join('\n'),
    { mode: 0o755 }
  );
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const run = (exitCode = 0) => {
  const result = spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${dir}${delimiter}${process.env.PATH}`,
      FAKE_DIR: dir,
      FAKE_EXIT: String(exitCode),
    },
  });
  const calls = existsSync(join(dir, 'calls'))
    ? readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n')
    : [];
  return { ...result, calls };
};

describe('deploy-free-disk.sh', () => {
  it('removes every image no container uses, whatever its age', () => {
    const res = run();

    expect(res.status).toBe(0);
    expect(res.calls).toEqual(['image prune -af']);
  });

  it('warns, without failing the deploy, when the prune fails', () => {
    const res = run(1);

    expect(res.status).toBe(0);
    expect(res.stdout).toContain('::warning::');
  });

  it('deploy.yml ships the script and runs it before pulling any image', () => {
    const text = read('.github/workflows/deploy.yml');

    expect(text).toMatch(/source:\s*'[^']*scripts\/deploy-free-disk\.sh[^']*'/);
    const freeDisk = text.indexOf('scripts/deploy-free-disk.sh\n');
    const firstPull = text.indexOf('docker pull "$IMAGE_PREFIX');
    expect(freeDisk).toBeGreaterThan(-1);
    expect(freeDisk).toBeLessThan(firstPull);
  });
});
