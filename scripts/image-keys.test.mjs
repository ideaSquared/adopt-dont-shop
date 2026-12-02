import { describe, expect, it } from 'vitest';

import {
  IMAGES,
  appArgs,
  bakeTarget,
  imagesFor,
  buildInputs,
  contentKey,
  isoWeek,
  keyTag,
  lookup,
  lookupCandidates,
  pushedRefs,
  releaseTag,
  workspaceClosure,
} from './image-keys.mjs';

// A tiny workspace: service.auth -> proto -> lib.types; app.client -> lib.api -> lib.types.
const PACKAGES = new Map([
  [
    '@adopt-dont-shop/service.auth',
    { dir: 'services/auth', deps: ['@adopt-dont-shop/proto', 'fastify'] },
  ],
  ['@adopt-dont-shop/proto', { dir: 'packages/proto', deps: ['@adopt-dont-shop/lib.types'] }],
  ['@adopt-dont-shop/lib.types', { dir: 'packages/lib.types', deps: [] }],
  ['@adopt-dont-shop/app.client', { dir: 'apps/client', deps: ['@adopt-dont-shop/lib.api'] }],
  ['@adopt-dont-shop/lib.api', { dir: 'packages/lib.api', deps: ['@adopt-dont-shop/lib.types'] }],
]);

const objectIds = paths => Object.fromEntries(paths.map(p => [p, `oid-${p}`]));

describe('workspaceClosure', () => {
  it('includes the package and every workspace package it depends on, transitively', () => {
    expect(workspaceClosure('@adopt-dont-shop/service.auth', PACKAGES)).toEqual([
      'packages/lib.types',
      'packages/proto',
      'services/auth',
    ]);
  });

  it('leaves out workspace packages the image does not depend on', () => {
    expect(workspaceClosure('@adopt-dont-shop/app.client', PACKAGES)).not.toContain(
      'packages/proto'
    );
  });
});

describe('buildInputs', () => {
  it('covers the service Dockerfile, the root build files and the closure', () => {
    const inputs = buildInputs('service-auth', PACKAGES);
    expect(inputs).toEqual(
      expect.arrayContaining([
        'Dockerfile.service',
        'pnpm-lock.yaml',
        'docs/legal',
        'services/auth',
        'packages/proto',
      ])
    );
    expect(inputs).not.toContain('Dockerfile.app');
  });

  it('covers the app Dockerfile and the bundle checks it runs', () => {
    const inputs = buildInputs('app-client', PACKAGES);
    expect(inputs).toEqual(
      expect.arrayContaining([
        'Dockerfile.app',
        'vite.shared.config.ts',
        'scripts/check-css-vars.mjs',
        'scripts/app-runtime-config.sh',
        'scripts/upload-sourcemaps.sh',
        'packages/lib.api',
      ])
    );
  });
});

describe('appArgs', () => {
  // A frontend built before the source map upload was pointed somewhere new
  // never uploaded there, so a new target means a rebuild, not a reuse.
  it('includes where the source maps are uploaded', () => {
    const env = {
      SENTRY_ORG: 'ideasquared',
      SENTRY_URL: 'https://glitchtip.example.com/',
      SENTRY_PROJECT_CLIENT: 'ads-staging',
    };
    expect(appArgs('app-client', env)).toMatchObject({
      SENTRY_ORG: 'ideasquared',
      SENTRY_URL: 'https://glitchtip.example.com/',
      SENTRY_PROJECT: 'ads-staging',
    });
  });

  it('never hashes the upload secrets', () => {
    const env = {
      SENTRY_AUTH_TOKEN: 't',
      SENTRY_ACCESS_CLIENT_ID: 'i',
      SENTRY_ACCESS_CLIENT_SECRET: 's',
    };
    const values = Object.values(appArgs('app-client', env));
    ['t', 'i', 's'].forEach(secret => expect(values).not.toContain(secret));
  });
});

describe('contentKey', () => {
  const base = { image: 'service-auth', week: '2026-W48', args: {} };
  const inputs = buildInputs('service-auth', PACKAGES);

  it('is stable for the same inputs', () => {
    expect(contentKey({ ...base, objectIds: objectIds(inputs) })).toBe(
      contentKey({ ...base, objectIds: objectIds(inputs) })
    );
  });

  it('changes when any input changes', () => {
    const changed = { ...objectIds(inputs), 'packages/lib.types': 'other' };
    expect(contentKey({ ...base, objectIds: changed })).not.toBe(
      contentKey({ ...base, objectIds: objectIds(inputs) })
    );
  });

  it('changes when a frontend build arg changes', () => {
    const appBase = { image: 'app-client', week: '2026-W48', objectIds: {} };
    expect(contentKey({ ...appBase, args: { VITE_API_BASE_URL: 'a' } })).not.toBe(
      contentKey({ ...appBase, args: { VITE_API_BASE_URL: 'b' } })
    );
  });

  // Base-image security patches (apk/apt upgrade) only land on a rebuild, so
  // no image is reused across weeks.
  it('changes every week', () => {
    expect(contentKey({ ...base, objectIds: objectIds(inputs) })).not.toBe(
      contentKey({ ...base, week: '2026-W49', objectIds: objectIds(inputs) })
    );
  });
});

describe('isoWeek', () => {
  it('returns the ISO-8601 week', () => {
    expect(isoWeek(new Date('2026-11-29T12:00:00Z'))).toBe('2026-W48');
    expect(isoWeek(new Date('2027-01-01T00:00:00Z'))).toBe('2026-W53');
  });
});

describe('tags', () => {
  it('suffixes frontend tags with the environment, never backend tags', () => {
    expect(releaseTag('app-client', 'abc', 'staging')).toBe('abc-staging');
    expect(releaseTag('service-auth', 'abc', 'staging')).toBe('abc');
    expect(keyTag('app-client', 'k1', 'production')).toBe('ck-k1-production');
    expect(keyTag('service-auth', 'k1', 'production')).toBe('ck-k1');
  });

  it('maps images to the bake targets that build their release image', () => {
    expect(bakeTarget('service-auth')).toBe('service-auth');
    expect(bakeTarget('app-client')).toBe('release-app-client');
  });
});

describe('IMAGES', () => {
  it('lists the 12 services and 3 apps', () => {
    expect(IMAGES).toHaveLength(15);
  });
});

describe('imagesFor', () => {
  it('adds the staging-only simulator for staging', () => {
    expect(imagesFor('staging')).toEqual([...IMAGES, 'app-dev']);
  });

  it('never builds or deploys the simulator for production', () => {
    expect(imagesFor('production')).toEqual(IMAGES);
    expect(imagesFor(undefined)).toEqual(IMAGES);
  });

  it('builds the simulator from its own release target', () => {
    expect(bakeTarget('app-dev')).toBe('release-app-dev');
  });
});

describe('pushedRefs', () => {
  it('reads image@digest for each pushed image from bake metadata', () => {
    const metadata = {
      'service-auth': {
        'image.name': 'ghcr.io/x/ads/service-auth:abc',
        'containerimage.digest': 'sha256:11',
      },
      'release-app-client': {
        'image.name': 'ghcr.io/x/ads/app-client:abc-production,ghcr.io/x/ads/app-client:other',
        'containerimage.digest': 'sha256:22',
      },
      'buildx.build.warnings': [],
    };
    expect(pushedRefs(metadata)).toEqual([
      'ghcr.io/x/ads/service-auth@sha256:11',
      'ghcr.io/x/ads/app-client@sha256:22',
    ]);
  });
});

describe('lookup', () => {
  const PREFIX = 'ghcr.io/ideasquared/adopt-dont-shop';
  // A fake registry: tag ref -> digest. Everything in it is signed.
  const io = tags => ({
    registryDigest: ref => tags[ref],
    signed: () => true,
  });
  const args = image => ({ image, sha: 'sha1', env: 'staging', key: 'newkey' });

  it('rebuilds an app whose release tag exists but was built with a different key', () => {
    const registry = io({
      [`${PREFIX}/app-client:sha1-staging`]: 'sha256:old',
      [`${PREFIX}/app-client:ck-oldkey-staging`]: 'sha256:old',
    });
    expect(lookup(args('app-client'), registry)).toBeUndefined();
  });

  it('reuses an app by its content key and retags it to the release tag', () => {
    const registry = io({
      [`${PREFIX}/app-client:sha1-staging`]: 'sha256:old',
      [`${PREFIX}/app-client:ck-newkey-staging`]: 'sha256:new',
    });
    expect(lookup(args('app-client'), registry)).toEqual({
      tag: 'ck-newkey-staging',
      inPlace: false,
      digest: 'sha256:new',
    });
  });

  it('never reuses an app from its release tag alone', () => {
    expect(lookupCandidates(args('app-admin')).map(c => c.tag)).toEqual(['ck-newkey-staging']);
  });

  it('still reuses a service from its own sha tag, then its content key', () => {
    expect(lookupCandidates(args('service-auth'))).toEqual([
      { tag: 'sha1', inPlace: true },
      { tag: 'ck-newkey', inPlace: false },
    ]);
    const registry = io({ [`${PREFIX}/service-auth:sha1`]: 'sha256:s' });
    expect(lookup(args('service-auth'), registry)).toMatchObject({ tag: 'sha1', inPlace: true });
  });

  it('skips an unsigned image', () => {
    const registry = {
      registryDigest: () => 'sha256:x',
      signed: () => false,
    };
    expect(lookup(args('app-client'), registry)).toBeUndefined();
  });
});
