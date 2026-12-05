import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

import {
  SERVICES,
  buildTargets,
  pushedDigestRef,
  promotionPlan,
  retagPairs,
  reuseDecision,
  servicesFrom,
} from './smoke-reuse.mjs';

const BEFORE = 'a'.repeat(40);
const passed = { check_runs: [{ status: 'completed', conclusion: 'success' }] };

const decide = (overrides = {}) =>
  reuseDecision({
    event: 'workflow_dispatch',
    ref: 'refs/heads/main',
    imageChanged: 'false',
    deployChanged: 'false',
    before: BEFORE,
    checkRuns: passed,
    ...overrides,
  });

describe('reuseDecision', () => {
  it('reuses the deployed commit when no image or smoke input changed and its smoke test passed', () => {
    expect(decide()).toMatchObject({ reuse: true });
  });

  it('runs the full test when an image input changed', () => {
    expect(decide({ imageChanged: 'true' })).toMatchObject({ reuse: false });
  });

  it('runs the full test when a file the smoke test boots with changed', () => {
    expect(decide({ deployChanged: 'true' })).toMatchObject({ reuse: false });
  });

  it('runs the full test when the previous smoke test did not pass, was cancelled or never ran', () => {
    expect(
      decide({ checkRuns: { check_runs: [{ status: 'completed', conclusion: 'failure' }] } })
    ).toMatchObject({ reuse: false });
    expect(
      decide({ checkRuns: { check_runs: [{ status: 'completed', conclusion: 'cancelled' }] } })
    ).toMatchObject({ reuse: false });
    expect(
      decide({ checkRuns: { check_runs: [{ status: 'in_progress', conclusion: null }] } })
    ).toMatchObject({ reuse: false });
    expect(decide({ checkRuns: { check_runs: [] } })).toMatchObject({ reuse: false });
    expect(decide({ checkRuns: undefined })).toMatchObject({ reuse: false });
  });

  it('only reuses on a deploy run on main', () => {
    expect(decide({ event: 'pull_request' })).toMatchObject({ reuse: false });
    expect(decide({ event: 'push' })).toMatchObject({ reuse: false });
    expect(decide({ ref: 'refs/heads/develop' })).toMatchObject({ reuse: false });
  });

  it('runs the full test when there is no deployed commit to reuse (a manual run)', () => {
    expect(decide({ before: '0'.repeat(40) })).toMatchObject({ reuse: false });
    expect(decide({ before: '' })).toMatchObject({ reuse: false });
  });

  it('always says why', () => {
    expect(decide().reason).toContain(BEFORE.slice(0, 7));
    expect(decide({ imageChanged: 'true' }).reason).toMatch(/image/);
  });
});

describe('retagPairs', () => {
  it('copies each service image from the previous commit tag to this one', () => {
    const pairs = retagPairs({ prefix: 'ghcr.io/x/ads', from: 'old', to: 'new' });
    expect(pairs).toHaveLength(12);
    expect(pairs[0]).toEqual({
      src: 'ghcr.io/x/ads/service-gateway:old',
      dst: 'ghcr.io/x/ads/service-gateway:new',
    });
  });

  it('lists the same services docker-bake.hcl builds', () => {
    const bake = readFileSync(join(import.meta.dirname, '..', 'docker-bake.hcl'), 'utf8');
    const block = bake.match(/target "services"[\s\S]*?svc = \[([\s\S]*?)\]/)?.[1] ?? '';
    const listed = [...block.matchAll(/"([a-z-]+)"/g)].map(m => m[1]);
    expect(SERVICES).toEqual(listed);
  });
});

describe('build once', () => {
  it('names the smoke-tested images as candidates for this commit, then promotes them to its tag', () => {
    const candidates = retagPairs({ prefix: 'ghcr.io/x/ads', from: 'smoke', to: 'abc-candidate' });
    expect(candidates[0]).toEqual({
      src: 'ghcr.io/x/ads/service-gateway:smoke',
      dst: 'ghcr.io/x/ads/service-gateway:abc-candidate',
    });
    const promoted = retagPairs({ prefix: 'ghcr.io/x/ads', from: 'abc-candidate', to: 'abc' });
    expect(promoted[11]).toEqual({
      src: 'ghcr.io/x/ads/service-ops:abc-candidate',
      dst: 'ghcr.io/x/ads/service-ops:abc',
    });
  });
});

describe('promoting by digest', () => {
  const P = 'ghcr.io/x/ads';
  const tested = SERVICES.map(
    (svc, i) => `${P}/service-${svc}@sha256:${String(i).padStart(2, '0')}ab`
  );

  it('reads the digest docker push recorded for the candidate', () => {
    expect(
      pushedDigestRef(
        ['other/repo@sha256:99', `${P}/service-ops@sha256:12ab`],
        `${P}/service-ops:abc-candidate`
      )
    ).toBe(`${P}/service-ops@sha256:12ab`);
    expect(() => pushedDigestRef([], `${P}/service-ops:abc-candidate`)).toThrow();
  });

  it('promotes and signs exactly the tested digests, never a tag', () => {
    const plan = promotionPlan(tested, 'abc');
    expect(plan).toHaveLength(12);
    expect(plan[0]).toEqual({
      src: `${P}/service-gateway@sha256:00ab`,
      dst: `${P}/service-gateway:abc`,
      sign: `${P}/service-gateway@sha256:00ab`,
    });
  });

  it('promotes only the services asked for, when some were reused by content key', () => {
    const plan = promotionPlan(tested, 'abc', ['pets', 'auth']);
    expect(plan.map(p => p.dst)).toEqual([`${P}/service-pets:abc`, `${P}/service-auth:abc`]);
  });

  it('refuses a plan that is missing a service or names one by tag', () => {
    expect(() => promotionPlan(tested.slice(1), 'abc')).toThrow(/gateway/);
    expect(() =>
      promotionPlan([`${P}/service-gateway:abc-candidate`, ...tested.slice(1)], 'abc')
    ).toThrow();
  });
});

describe('servicesFrom', () => {
  it('reads a space-separated image list, ignoring anything that is not a service', () => {
    expect(servicesFrom('service-pets  service-auth app-client')).toEqual(['pets', 'auth']);
  });

  it('means every service when unset or "all", and none when empty', () => {
    expect(servicesFrom(undefined)).toEqual(SERVICES);
    expect(servicesFrom('all')).toEqual(SERVICES);
    expect(servicesFrom('')).toEqual([]);
  });
});

describe('buildTargets', () => {
  const missing = ['service-gateway', 'app-client', 'app-admin', 'app-rescue'];

  it('leaves a promoted service out of the bake, so it is signed once, from the promotion', () => {
    expect(buildTargets(missing, 'service-gateway')).toEqual([
      'release-app-client',
      'release-app-admin',
      'release-app-rescue',
    ]);
  });

  it('bakes the bake targets plus the promoted refs to exactly the missing count', () => {
    const baked = buildTargets(missing, 'service-gateway');
    const promoted = servicesFrom('service-gateway');
    expect(baked.length + promoted.length).toBe(missing.length);
  });

  it('builds everything missing when nothing was promoted', () => {
    expect(buildTargets(missing, '')).toEqual([
      'service-gateway',
      'release-app-client',
      'release-app-admin',
      'release-app-rescue',
    ]);
  });

  it('matches whole names, so service-auth does not hide service-auth-extra', () => {
    expect(buildTargets(['service-auth', 'service-authx'], 'service-auth')).toEqual([
      'service-authx',
    ]);
  });

  it('accepts several promoted services', () => {
    expect(buildTargets(missing, 'service-gateway service-auth')).toEqual([
      'release-app-client',
      'release-app-admin',
      'release-app-rescue',
    ]);
  });
});
