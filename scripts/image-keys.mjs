#!/usr/bin/env node
// Per-image content keys, so an image whose inputs did not change is reused
// instead of rebuilt, re-pushed and restarted.
//
// An image's key hashes the git object ids of everything its Dockerfile reads:
// the Dockerfile, the root build files, and the directory of every workspace
// package in its dependency closure (what `turbo prune` copies). Frontend keys
// also hash the per-environment build args (VITE_*, Sentry). The ISO week is
// hashed in too, so every image is rebuilt at least weekly and picks up the
// base image's `apk upgrade` / `apt-get upgrade` security patches.
//
// A service image's own `<sha>` tag is reused too; an app image is reused only
// by content key, since its build values can change after it was built.
//
// A built, signed release image also gets a `ck-<key>` tag (`ck-<key>-<env>`
// for frontends). A later commit with the same key copies that digest to its
// own `<sha>` tag (cosign signatures are on the digest, so they carry over).
//
//   node scripts/image-keys.mjs resolve    which images can be reused (by
//                                          `<sha>` or `ck-` tag) and which
//                                          must be built
//   node scripts/image-keys.mjs retag      copy the reusable digests to
//                                          this commit's release tags
//   node scripts/image-keys.mjs sign       sign by digest every image a bake
//                                          pushed (METADATA) plus EXTRA_REFS_FILE,
//                                          failing unless there are EXPECTED
//   node scripts/image-keys.mjs tag-keys   add `ck-` tags to images built in
//                                          this run (after they are signed)
//
// Any doubt (a failed lookup, an unsigned image) means a build, never a reuse.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SERVICES = [
  'gateway',
  'auth',
  'notifications',
  'pets',
  'rescue',
  'applications',
  'chat',
  'moderation',
  'matching',
  'audit',
  'cms',
  'ops',
];
export const APPS = ['client', 'admin', 'rescue'];
export const IMAGES = [...SERVICES.map(s => `service-${s}`), ...APPS.map(a => `app-${a}`)];
// The simulator (apps/dev) is hosted on staging only: never built, signed or deployed for
// production (ADR 0017, amendment 2026-12-02).
export const STAGING_ONLY_APPS = ['dev'];
// The images a release for `environment` is made of.
export const imagesFor = environment => [
  ...IMAGES,
  ...(environment === 'staging' ? STAGING_ONLY_APPS.map(a => `app-${a}`) : []),
];

// Bumping this invalidates every key (forces a full rebuild).
const KEY_VERSION = '1';
const SCOPE = '@adopt-dont-shop/';
const PREFIX = 'ghcr.io/ideasquared/adopt-dont-shop';
const IDENTITY_REGEX =
  '^https://github.com/ideaSquared/adopt-dont-shop/\\.github/workflows/.+@refs/heads/main$';
const ISSUER = 'https://token.actions.githubusercontent.com';

// Root files both Dockerfiles read (`COPY . .` + turbo prune + the tsconfig copies).
const ROOT_INPUTS = [
  '.dockerignore',
  '.npmrc',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  'tsconfig.base.json',
  'tsconfig.cjs.base.json',
  'tsconfig.lib.base.json',
  'tsconfig.service.base.json',
];
const SERVICE_INPUTS = ['Dockerfile.service', 'docs/legal'];
const APP_INPUTS = [
  'Dockerfile.app',
  'vite.shared.config.ts',
  'scripts/check-runtime-require.mjs',
  'scripts/check-css-vars.mjs',
  'scripts/app-runtime-config.sh',
  'scripts/upload-sourcemaps.sh',
];

const isApp = image => image.startsWith('app-');
const packageOf = image =>
  isApp(image) ? `${SCOPE}app.${image.slice(4)}` : `${SCOPE}service.${image.slice(8)}`;

export const releaseTag = (image, sha, env) => (isApp(image) ? `${sha}-${env}` : sha);
export const keyTag = (image, key, env) => (isApp(image) ? `ck-${key}-${env}` : `ck-${key}`);
export const bakeTarget = image => (isApp(image) ? `release-${image}` : image);

// Sorted dirs of `name` and every workspace package it depends on.
export const workspaceClosure = (name, packages) => {
  const visit = (pending, seen) => {
    if (pending.length === 0) return seen;
    const [next, ...rest] = pending;
    if (seen.has(next) || !packages.has(next)) return visit(rest, seen);
    return visit([...rest, ...packages.get(next).deps], new Set([...seen, next]));
  };
  return [...visit([name], new Set())].map(n => packages.get(n).dir).sort();
};

export const buildInputs = (image, packages) => [
  ...ROOT_INPUTS,
  ...(isApp(image) ? APP_INPUTS : SERVICE_INPUTS),
  ...workspaceClosure(packageOf(image), packages),
];

export const contentKey = ({ image, week, objectIds, args }) => {
  const lines = [
    `v${KEY_VERSION}`,
    `image ${image}`,
    `week ${week}`,
    ...Object.keys(objectIds)
      .sort()
      .map(p => `path ${p} ${objectIds[p]}`),
    ...Object.keys(args)
      .sort()
      .map(k => `arg ${k} ${args[k]}`),
  ];
  return createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 32);
};

export const isoWeek = date => {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
};

// ---------------------------------------------------------------------------
// I/O below: the workspace on disk, git, the registry, cosign.
// ---------------------------------------------------------------------------

const readWorkspace = root =>
  new Map(
    ['apps', 'packages', 'services']
      .flatMap(group =>
        readdirSync(join(root, group), { withFileTypes: true })
          .filter(e => e.isDirectory() && existsSync(join(root, group, e.name, 'package.json')))
          .map(e => `${group}/${e.name}`)
      )
      .map(dir => {
        const pkg = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'));
        const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
        return [pkg.name, { dir, deps }];
      })
  );

const gitObjectId = path => {
  try {
    return execFileSync('git', ['rev-parse', `HEAD:${path}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'missing';
  }
};

// Build args a frontend bakes in; read from the same env vars docker-bake.hcl uses.
export const appArgs = (image, env) => {
  const app = image.slice(4);
  return {
    APP_NAME: app,
    DEPLOY_ENV: env.ENVIRONMENT ?? '',
    VITE_API_BASE_URL: env.VITE_API_BASE_URL ?? '',
    VITE_WS_BASE_URL: env.VITE_WS_BASE_URL ?? '',
    VITE_SENTRY_DSN: env.VITE_SENTRY_DSN ?? '',
    VITE_STATSIG_CLIENT_KEY: env.VITE_STATSIG_CLIENT_KEY ?? '',
    SENTRY_ORG: env.SENTRY_ORG ?? '',
    SENTRY_URL: env.SENTRY_URL ?? '',
    SENTRY_PROJECT: env[`SENTRY_PROJECT_${app.toUpperCase()}`] ?? '',
  };
};

export const computeKeys = ({ root, images, env, week }) => {
  const packages = readWorkspace(root);
  return Object.fromEntries(
    images.map(image => {
      const inputs = buildInputs(image, packages);
      const objectIds = Object.fromEntries(inputs.map(p => [p, gitObjectId(p)]));
      const args = isApp(image) ? appArgs(image, env) : {};
      return [image, contentKey({ image, week, objectIds, args })];
    })
  );
};

const registryDigest = ref => {
  try {
    const out = execFileSync(
      'docker',
      ['buildx', 'imagetools', 'inspect', ref, '--format', '{{.Manifest.Digest}}'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    return /^sha256:[0-9a-f]{64}$/.test(out) ? out : undefined;
  } catch {
    return undefined;
  }
};

const signed = (image, digest, skipVerify) => {
  if (skipVerify) return true;
  try {
    execFileSync(
      'cosign',
      [
        'verify',
        '--certificate-identity-regexp',
        IDENTITY_REGEX,
        '--certificate-oidc-issuer',
        ISSUER,
        `${PREFIX}/${image}@${digest}`,
      ],
      { stdio: 'ignore' }
    );
    return true;
  } catch {
    return false;
  }
};

// Tags to try, in order. A service's `<sha>` tag is only ever pushed by a
// build of this commit, and its inputs are all in git, so it is as good as the
// content key. An app's `<sha>-<env>` tag is not: the build values (VITE_*,
// Sentry) come from the environment's vars and can change after that image was
// built, so an app is reused only through its content key, which hashes them.
export const lookupCandidates = ({ image, sha, env, key }) => [
  ...(isApp(image) ? [] : [{ tag: releaseTag(image, sha, env), inPlace: true }]),
  { tag: keyTag(image, key, env), inPlace: false },
];

// First signed hit wins.
export const lookup = ({ image, sha, env, key, skipVerify }, io = { registryDigest, signed }) =>
  lookupCandidates({ image, sha, env, key })
    .map(c => ({ ...c, digest: io.registryDigest(`${PREFIX}/${image}:${c.tag}`) }))
    .find(c => c.digest !== undefined && io.signed(image, c.digest, skipVerify));

const writeOutput = (name, value) => {
  const line = `${name}=${typeof value === 'string' ? value : JSON.stringify(value)}`;
  console.log(line);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
};

const selectedImages = env => {
  const release = imagesFor(env.ENVIRONMENT);
  return (env.IMAGES ?? release.join(' ')).split(/\s+/).filter(i => release.includes(i));
};

const resolve = () => {
  const env = process.env;
  const images = selectedImages(env);
  const keys = computeKeys({ root: process.cwd(), images, env, week: isoWeek(new Date()) });
  const found = images.map(image => ({
    image,
    hit: lookup({
      image,
      sha: env.SHA,
      env: env.ENVIRONMENT,
      key: keys[image],
      skipVerify: env.SKIP_VERIFY === 'true',
    }),
  }));
  found.forEach(({ image, hit }) =>
    console.log(
      hit
        ? `reuse ${image} from :${hit.tag} (${hit.digest.slice(0, 19)})`
        : `build ${image} (key ${keys[image]})`
    )
  );
  const reusable = Object.fromEntries(
    found.filter(f => f.hit).map(({ image, hit }) => [image, { ...hit }])
  );
  const missing = found.filter(f => !f.hit).map(f => f.image);
  writeOutput('keys', keys);
  writeOutput('reusable', reusable);
  writeOutput('missing', missing);
  writeOutput('missing_count', String(missing.length));
  writeOutput('missing_targets', missing.map(bakeTarget).join(','));
  writeOutput('missing_services', missing.filter(i => !isApp(i)).join(' '));
  writeOutput('all_reused', String(missing.length === 0));
};

const imagetoolsCopy = (src, dst) => {
  console.log(`${src} -> ${dst}`);
  execFileSync('docker', ['buildx', 'imagetools', 'create', '--tag', dst, src], {
    stdio: 'inherit',
  });
};

const retag = () => {
  const env = process.env;
  const reusable = JSON.parse(env.REUSABLE ?? '{}');
  Object.entries(reusable)
    .filter(([, hit]) => !hit.inPlace)
    .forEach(([image, hit]) =>
      imagetoolsCopy(
        `${PREFIX}/${image}@${hit.digest}`,
        `${PREFIX}/${image}:${releaseTag(image, env.SHA, env.ENVIRONMENT)}`
      )
    );
};

// BUILT_REFS: newline-separated `<prefix>/<image>@sha256:...` refs pushed and signed in this run.
const tagKeys = () => {
  const env = process.env;
  const keys = JSON.parse(env.KEYS ?? '{}');
  (env.BUILT_REFS ?? '')
    .split('\n')
    .map(r => r.trim())
    .filter(Boolean)
    .forEach(ref => {
      const image = ref.slice(ref.lastIndexOf('/') + 1, ref.indexOf('@'));
      if (keys[image] === undefined) return;
      imagetoolsCopy(ref, `${PREFIX}/${image}:${keyTag(image, keys[image], env.ENVIRONMENT)}`);
    });
};

// `image@digest` for every image in a `docker buildx bake` metadata file.
export const pushedRefs = metadata =>
  Object.values(metadata)
    .filter(v => v !== null && typeof v === 'object' && v['containerimage.digest'])
    .map(v => {
      const name = v['image.name'].split(',')[0];
      return `${name.slice(0, name.lastIndexOf(':'))}@${v['containerimage.digest']}`;
    });

const sign = () => {
  const env = process.env;
  const extra =
    env.EXTRA_REFS_FILE && existsSync(env.EXTRA_REFS_FILE)
      ? readFileSync(env.EXTRA_REFS_FILE, 'utf8').split('\n')
      : [];
  const refs = [...pushedRefs(JSON.parse(env.METADATA || '{}')), ...extra]
    .map(r => r.trim())
    .filter(Boolean);
  const expected = Number(env.EXPECTED);
  if (refs.length !== expected) {
    console.error(`Expected ${expected} pushed images, got ${refs.length}: ${refs.join(' ')}`);
    process.exit(1);
  }
  refs.forEach(ref => {
    console.log(`Signing ${ref}`);
    execFileSync('bash', ['scripts/cosign-sign.sh', ref], { stdio: 'inherit' });
  });
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `refs<<REFS_EOF\n${refs.join('\n')}\nREFS_EOF\n`);
  }
};

const MODES = { resolve, retag, sign, 'tag-keys': tagKeys };

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const mode = MODES[process.argv[2]];
  if (mode === undefined) {
    console.error(`usage: image-keys.mjs ${Object.keys(MODES).join('|')}`);
    process.exit(2);
  }
  mode();
}
