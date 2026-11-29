// Every error report carries the deployed commit SHA as its release, and the
// services and the apps report the same value for one deploy. The value comes
// from DEPLOY_SHA in the host .env (scripts/deploy-pin-env.sh) at container
// start, never from a build arg, so reused images (scripts/image-keys.mjs)
// still report the deploy they run in.
import { existsSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(ROOT, path), 'utf8');

const RELEASE_FROM_DEPLOY_SHA = /^\s+SENTRY_RELEASE: \$\{DEPLOY_SHA:\?[^}]*\}$/m;

const topLevelBlock = (text, key) => {
  const rest = text.slice(text.indexOf(`\n${key}:`) + 1);
  const end = rest.search(/\n\S/);
  return end === -1 ? rest : rest.slice(0, end);
};

const serviceBlock = (text, service) => {
  const rest = text.slice(text.indexOf(`\n  ${service}:\n`) + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
};

describe.each([
  ['docker-compose.staging.yml', 'staging'],
  ['docker-compose.prod.yml', 'production'],
])('%s', (file, env) => {
  const text = read(file);

  it('tags every service that inherits the shared env with the deployed SHA', () => {
    expect(topLevelBlock(text, 'x-service-env')).toMatch(RELEASE_FROM_DEPLOY_SHA);
  });

  it('tags the gateway, which has its own env block, with the deployed SHA', () => {
    expect(serviceBlock(text, 'service-gateway')).toMatch(RELEASE_FROM_DEPLOY_SHA);
  });

  it('gives the app containers the same release and their environment', () => {
    const apps = topLevelBlock(text, 'x-app-common');
    expect(apps).toMatch(RELEASE_FROM_DEPLOY_SHA);
    expect(apps).toMatch(new RegExp(`^\\s+DEPLOY_ENV: ${env}$`, 'm'));
  });
});

describe('Dockerfile.app', () => {
  const dockerfile = read('Dockerfile.app');

  it('writes the runtime config when the container starts', () => {
    expect(dockerfile).toMatch(
      /COPY --chmod=755 scripts\/app-runtime-config\.sh \/docker-entrypoint\.d\/\S+\.sh/
    );
  });

  it('serves the runtime config uncached, ahead of the long-cache .js rule', () => {
    expect(dockerfile).toMatch(
      /location = \/runtime-config\.js \{[^}]*alias \/tmp\/runtime-config\.js;/
    );
    expect(dockerfile).toMatch(/location = \/runtime-config\.js \{[^}]*no-store/);
  });

  it('bakes no release into the bundle', () => {
    expect(dockerfile).not.toMatch(/VITE_APP_RELEASE/);
  });
});

describe.each(['client', 'admin', 'rescue'])('app.%s', app => {
  it('loads the runtime config before the bundle', () => {
    const html = read(`apps/${app}/index.html`);
    const config = html.indexOf('<script src="/runtime-config.js"></script>');
    expect(config).toBeGreaterThan(-1);
    expect(config).toBeLessThan(html.indexOf('src="/src/main.tsx"'));
  });

  it('ships an empty runtime config for the dev server', () => {
    expect(existsSync(join(ROOT, `apps/${app}/public/runtime-config.js`))).toBe(true);
  });
});
