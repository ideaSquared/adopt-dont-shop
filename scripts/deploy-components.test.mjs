import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';

import { deployComponents } from './deploy-components.mjs';
import { imagesFor } from './image-keys.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'deploy-components.mjs');
const RUN_ID = '4242-1';
const IMAGES = ['service-gateway', 'service-auth', 'service-pets', 'app-client'];

/** @param {...string} records lines read back from the host, without the run id */
const report = (...records) =>
  deployComponents({
    images: IMAGES,
    marker: records.map(r => `${RUN_ID} ${r}`).join('\n'),
    runId: RUN_ID,
  });

const statuses = components => Object.fromEntries(components.map(c => [c.name, c.status]));

describe('deployComponents', () => {
  it('reports changed images as deployed and the rest as skipped, in release order', () => {
    expect(report('success', 'changed service-pets,service-auth')).toEqual([
      { name: 'service-gateway', status: 'skipped', detail: 'unchanged' },
      { name: 'service-auth', status: 'deployed', detail: 'healthy' },
      { name: 'service-pets', status: 'deployed', detail: 'healthy' },
      { name: 'app-client', status: 'skipped', detail: 'unchanged' },
    ]);
  });

  it('skips every image when the deploy changed none', () => {
    const components = report('success', 'changed ');
    expect(components).toHaveLength(IMAGES.length);
    expect(components.every(c => c.status === 'skipped')).toBe(true);
  });

  it('marks the images that were rolled back and keeps the healthy changes deployed', () => {
    const components = report(
      'rolled_back service-auth,service-gateway',
      'changed service-gateway,service-auth,app-client'
    );
    expect(statuses(components)).toEqual({
      'service-gateway': 'rolled-back',
      'service-auth': 'rolled-back',
      'service-pets': 'skipped',
      'app-client': 'deployed',
    });
  });

  it('marks an image that could not be restored as failed and asks for manual action', () => {
    const components = report('rollback_failed service-pets', 'changed service-pets,app-client');
    expect(components.find(c => c.name === 'service-pets')).toEqual({
      name: 'service-pets',
      status: 'failed',
      detail: 'manual action needed',
    });
    expect(statuses(components)['app-client']).toBe('deployed');
  });

  it('marks an unhealthy image as failed even when this deploy did not change it', () => {
    const components = report('rollback_failed service-auth', 'changed service-pets');
    expect(statuses(components)['service-auth']).toBe('failed');
  });

  it('does not call an image deployed when it was rolled back beside one that could not be', () => {
    const components = report(
      'rollback_failed service-pets',
      'also_rolled_back service-gateway,service-pets',
      'changed service-gateway,service-pets'
    );
    expect(statuses(components)).toMatchObject({
      'service-gateway': 'rolled-back',
      'service-pets': 'failed',
    });
  });

  it.each(['started', 'something_new'])(
    'never claims a changed image is deployed when the outcome is "%s"',
    outcome => {
      const components = report(outcome, 'changed service-pets');
      expect(components.find(c => c.name === 'service-pets')).toEqual({
        name: 'service-pets',
        status: 'failed',
        detail: 'deploy stopped before its health was confirmed',
      });
      expect(statuses(components)['service-auth']).toBe('skipped');
    }
  );

  it('says nothing per image when the deploy stopped before working out what changed', () => {
    expect(report('started')).toEqual([]);
  });

  it('says nothing per image when the run never reached the server', () => {
    expect(deployComponents({ images: IMAGES, marker: '', runId: RUN_ID })).toEqual([]);
  });

  it('ignores records left by another run', () => {
    const marker = '1111-1 success\n1111-1 changed service-pets';
    expect(deployComponents({ images: IMAGES, marker, runId: RUN_ID })).toEqual([]);
  });

  it('ignores an earlier run’s changed images when this run stopped before recording its own', () => {
    const marker = `${RUN_ID} started\n1111-1 changed service-pets`;
    expect(deployComponents({ images: IMAGES, marker, runId: RUN_ID })).toEqual([]);
  });
});

describe('deploy-components.mjs', () => {
  const run = env => {
    const dir = mkdtempSync(join(tmpdir(), 'deploy-components-'));
    try {
      const output = join(dir, 'output');
      const summary = join(dir, 'summary');
      const { status } = spawnSync('node', [SCRIPT], {
        env: {
          ...process.env,
          RUN_ID,
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: summary,
          ...env,
        },
        encoding: 'utf8',
      });
      return {
        status,
        components: JSON.parse(readFileSync(output, 'utf8').replace(/^components=/, '')),
        summary: readFileSync(summary, 'utf8'),
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it.each(['staging', 'production'])('covers every image of a %s release', ENVIRONMENT => {
    const r = run({ ENVIRONMENT, MARKER: `${RUN_ID} success\n${RUN_ID} changed service-pets\n` });
    expect(r.status).toBe(0);
    expect(r.components.map(c => c.name)).toEqual(imagesFor(ENVIRONMENT));
    expect(r.summary).toContain('| service-pets | deployed | healthy |');
  });

  describe('for a rollback', () => {
    const ROLLBACK_SHA = '1b52b8ae5b29578fd260cf931958cdadf7df321d';
    const released = ['service-gateway', 'service-auth', 'app-client'];
    const rollback = outcome =>
      run({
        ENVIRONMENT: 'staging',
        IMAGES: released.join(' '),
        ROLLBACK_SHA,
        MARKER: `${RUN_ID} ${outcome}\n${RUN_ID} changed ${released.join(',')}\n`,
      }).components;

    it('reports every image of the release as deployed, and none the release does not have', () => {
      expect(rollback('success')).toEqual(
        released.map(name => ({ name, status: 'deployed', detail: 'rolled back to 1b52b8a' }))
      );
    });

    it('reports them as failed when the stack moved but its health was never confirmed', () => {
      expect(rollback('started')).toEqual(
        released.map(name => ({
          name,
          status: 'failed',
          detail: 'rollback stopped before its health was confirmed',
        }))
      );
    });
  });

  it('writes an empty list and says so in the summary when there is no record', () => {
    const r = run({ ENVIRONMENT: 'staging', MARKER: '' });
    expect(r.status).toBe(0);
    expect(r.components).toEqual([]);
    expect(r.summary).toContain('No per-image result');
  });
});
