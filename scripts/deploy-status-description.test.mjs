import { spawnSync } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'deploy-status-description.sh');

const RUN_ID = '4242';
const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const ALL_SERVICES =
  'service-applications,service-audit,service-auth,service-chat,service-cms,service-gateway,service-matching,service-moderation,service-notifications,service-ops,service-pets,service-rescue';

/**
 * @param {string | undefined} marker contents of the host's deploy-outcome file
 */
function describeOutcome(marker) {
  const env = { ...process.env, RUN_ID, SHA };
  if (marker === undefined) {
    delete env.MARKER;
  } else {
    env.MARKER = marker;
  }
  const result = spawnSync('bash', [SCRIPT], { env, encoding: 'utf8' });
  const fields = Object.fromEntries(
    result.stdout
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])
  );
  return { status: result.status, ...fields };
}

describe('deploy-status-description.sh', () => {
  it('reports a healthy deploy as success', () => {
    expect(describeOutcome(`${RUN_ID} success`)).toEqual({
      status: 0,
      state: 'success',
      description: 'Deployed a1b2c3d; health checks passed.',
    });
  });

  it('names the images it rolled back when the rest of the deploy is healthy', () => {
    expect(describeOutcome(`${RUN_ID} rolled_back service-auth,service-pets`)).toEqual({
      status: 0,
      state: 'failure',
      description:
        'Health check failed; rolled back service-auth, service-pets. The rest of a1b2c3d is deployed and healthy.',
    });
  });

  it('asks for manual action naming the images it could not restore', () => {
    expect(describeOutcome(`${RUN_ID} rollback_failed service-pets`)).toEqual({
      status: 0,
      state: 'failure',
      description: 'Health check failed; could not restore service-pets. Manual action needed.',
    });
  });

  it('reads only the outcome when the host’s other records follow it', () => {
    const marker = [
      `${RUN_ID} rollback_failed service-pets`,
      `${RUN_ID} also_rolled_back service-auth`,
      `${RUN_ID} changed service-auth,service-pets`,
    ].join('\n');
    expect(describeOutcome(marker).description).toBe(
      'Health check failed; could not restore service-pets. Manual action needed.'
    );
  });

  it('counts the images instead of naming them when the list is too long', () => {
    expect(describeOutcome(`${RUN_ID} rolled_back ${ALL_SERVICES}`).description).toBe(
      'Health check failed; rolled back 12 images. The rest of a1b2c3d is deployed and healthy.'
    );
  });

  it('reports a failure before the health check', () => {
    expect(describeOutcome(`${RUN_ID} started`)).toEqual({
      status: 0,
      state: 'failure',
      description: 'Deploy failed before the health check. See the logs.',
    });
  });

  it('ignores a marker left by an earlier run', () => {
    expect(describeOutcome('1111 success')).toEqual({
      status: 0,
      state: 'failure',
      description: 'Deploy failed before reaching the server. See the logs.',
    });
  });

  it('treats a missing marker as a failure before reaching the server', () => {
    expect(describeOutcome(undefined)).toEqual({
      status: 0,
      state: 'failure',
      description: 'Deploy failed before reaching the server. See the logs.',
    });
  });

  it('keeps every description within GitHub’s 140-character limit', () => {
    const markers = [
      `${RUN_ID} success`,
      `${RUN_ID} rolled_back ${ALL_SERVICES}`,
      `${RUN_ID} rollback_failed ${ALL_SERVICES}`,
      `${RUN_ID} started`,
      '',
    ];
    markers.forEach(marker => {
      expect(describeOutcome(marker).description.length).toBeLessThanOrEqual(140);
    });
  });
});
