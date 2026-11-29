import { execFileSync } from 'child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, 'deploy-keep-tags.sh');
const PREFIX = 'ghcr.io/x/ads';
const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const PINNED = 'c'.repeat(40);

let dir;

// A fake `docker image inspect --format {{.Id}} <ref>` answering from IDS
// ("ref=id ref=id"); a ref not listed is not present locally.
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'deploy-keep-tags-'));
  const docker = join(dir, 'docker');
  writeFileSync(
    docker,
    [
      '#!/bin/sh',
      'ref="$5"',
      'for pair in $IDS; do [ "${pair%%=*}" = "$ref" ] && { echo "${pair#*=}"; exit 0; }; done',
      'exit 1',
      '',
    ].join('\n')
  );
  chmodSync(docker, 0o755);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const run = ({ env, ids, images = 'service-auth service-pets app-client', overrides = '' }) => {
  writeFileSync(join(dir, '.env'), env);
  const out = execFileSync('bash', [SCRIPT], {
    cwd: dir,
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      SHA: NEW,
      ENV: 'staging',
      IMAGE_PREFIX: PREFIX,
      IMAGES: images,
      TAG_OVERRIDES: overrides,
      IDS: Object.entries(ids)
        .map(([ref, id]) => `${PREFIX}/${ref}=${id}`)
        .join(' '),
    },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return Object.fromEntries(
    out
      .trim()
      .split('\n')
      .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])
  );
};

describe('deploy-keep-tags.sh', () => {
  it('keeps the running tag of an image whose content did not change, so it is not restarted', () => {
    const result = run({
      env: `DEPLOY_SHA=${OLD}\n`,
      ids: {
        [`service-auth:${OLD}`]: 'id-auth',
        [`service-auth:${NEW}`]: 'id-auth',
        [`service-pets:${OLD}`]: 'id-pets-old',
        [`service-pets:${NEW}`]: 'id-pets-new',
        [`app-client:${OLD}-staging`]: 'id-client',
        [`app-client:${NEW}-staging`]: 'id-client',
      },
    });
    expect(result.overrides).toBe(`SERVICE_AUTH_TAG=${OLD},APP_CLIENT_TAG=${OLD}`);
    expect(result.changed).toBe('service-pets');
    expect(result.previous).toBe(
      `SERVICE_AUTH_TAG=${OLD},SERVICE_PETS_TAG=${OLD},APP_CLIENT_TAG=${OLD}`
    );
  });

  it('reads the running tag from an earlier override when there is one', () => {
    const result = run({
      env: `DEPLOY_SHA=${OLD}\nSERVICE_AUTH_TAG=${PINNED}\n`,
      images: 'service-auth',
      ids: { [`service-auth:${PINNED}`]: 'id', [`service-auth:${NEW}`]: 'id' },
    });
    expect(result.overrides).toBe(`SERVICE_AUTH_TAG=${PINNED}`);
    expect(result.changed).toBe('');
  });

  it('treats an image as changed when the running one is not present locally', () => {
    const result = run({
      env: `DEPLOY_SHA=${OLD}\n`,
      images: 'service-auth',
      ids: { [`service-auth:${NEW}`]: 'id' },
    });
    expect(result.overrides).toBe('');
    expect(result.changed).toBe('service-auth');
  });

  it("honours this deploy's manual overrides, comparing against the pinned image", () => {
    const result = run({
      env: `DEPLOY_SHA=${OLD}\n`,
      images: 'service-auth service-pets',
      overrides: `SERVICE_PETS_TAG=${PINNED}`,
      ids: {
        [`service-auth:${OLD}`]: 'a1',
        [`service-auth:${NEW}`]: 'a2',
        [`service-pets:${OLD}`]: 'p-old',
        [`service-pets:${PINNED}`]: 'p-pinned',
      },
    });
    expect(result.overrides).toBe(`SERVICE_PETS_TAG=${PINNED}`);
    expect(result.changed).toBe('service-auth service-pets');
  });

  it('counts every image as changed on a first deploy', () => {
    const result = run({ env: 'POSTGRES_DB=x\n', images: 'service-auth', ids: {} });
    expect(result.changed).toBe('service-auth');
    expect(result.previous).toBe('');
  });
});
