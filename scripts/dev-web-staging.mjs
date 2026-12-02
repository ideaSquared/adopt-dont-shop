#!/usr/bin/env node
/**
 * `pnpm dev:web:staging [client] [admin] [rescue] [dev]` — run the frontend apps on this machine
 * against the staging backend. No Docker, no local gateway, services or database.
 *
 * Each app's Vite dev server proxies its backend calls to that app's staging hostname (see
 * getDevProxy in vite.shared.config.ts). Staging sits behind Cloudflare Access, so the script
 * first gets your Access token from `cloudflared`, opening the GitHub login in a browser when
 * there is no valid one. The token lasts 24 hours; rerun the script when it expires.
 *
 * The dev app (apps/dev) also runs the ops service's demo recipes through staging-api's
 * `/ops/v1`, which checks a GitHub token instead of the Access session: the script reads yours
 * with `gh auth token` (you need the GitHub CLI, logged in with the `read:org` scope).
 *
 * With no arguments it starts all four apps.
 */
import { spawn, spawnSync } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const STAGING_ORIGINS = {
  client: 'https://staging.adoptdontshop.app',
  admin: 'https://staging-admin.adoptdontshop.app',
  rescue: 'https://staging-rescue.adoptdontshop.app',
  dev: 'https://staging.adoptdontshop.app',
};

const STAGING_OPS_ORIGIN = 'https://staging-api.adoptdontshop.app';

export function resolveApps(names) {
  const unknown = names.filter(name => !(name in STAGING_ORIGINS));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown app: ${unknown.join(', ')}. Choose from ${Object.keys(STAGING_ORIGINS).join(', ')}.`
    );
  }
  const chosen = names.length > 0 ? names : Object.keys(STAGING_ORIGINS);
  return chosen.map(name => ({
    name,
    pkg: `@adopt-dont-shop/app.${name}`,
    origin: STAGING_ORIGINS[name],
  }));
}

// The empty VITE_* values override .env, which points the apps straight at the local
// gateway: empty means same origin, i.e. through the Vite proxy.
export function childEnv(baseEnv, app, accessToken, githubToken) {
  return {
    ...baseEnv,
    VITE_API_BASE_URL: '',
    VITE_WS_BASE_URL: '',
    DEV_PROXY_TARGET: app.origin,
    DEV_PROXY_ACCESS_TOKEN: accessToken,
    ...(app.name === 'dev'
      ? { DEV_OPS_TARGET: STAGING_OPS_ORIGIN, DEV_OPS_TOKEN: githubToken }
      : {}),
  };
}

export function isTokenUsable(token, now = Date.now()) {
  const payload = token.trim().split('.')[1];
  if (!payload) {
    return false;
  }
  try {
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return typeof exp === 'number' && exp * 1000 > now;
  } catch {
    return false;
  }
}

const storedToken = origin =>
  spawnSync('cloudflared', ['access', 'token', `-app=${origin}`], { encoding: 'utf8' }).stdout ??
  '';

function accessToken(origin) {
  const existing = storedToken(origin);
  if (isTokenUsable(existing)) {
    return existing.trim();
  }
  spawnSync('cloudflared', ['access', 'login', origin], { stdio: 'inherit' });
  const fresh = storedToken(origin);
  if (!isTokenUsable(fresh)) {
    throw new Error(
      `No Cloudflare Access token for ${origin}. You must be in the AdoptDontShop GitHub team.`
    );
  }
  return fresh.trim();
}

function githubToken() {
  const result = spawnSync('gh', ['auth', 'token'], { encoding: 'utf8' });
  const token = result.stdout?.trim() ?? '';
  if (result.error || token === '') {
    throw new Error(
      'The dev app needs your GitHub token. Install the GitHub CLI and run `gh auth login` (with the read:org scope).'
    );
  }
  return token;
}

function main() {
  const apps = resolveApps(process.argv.slice(2));

  if (spawnSync('cloudflared', ['--version']).error) {
    throw new Error(
      'cloudflared is not installed. See https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/'
    );
  }

  const opsToken = apps.some(app => app.name === 'dev') ? githubToken() : undefined;

  const children = apps.map(app =>
    spawn('pnpm', ['--filter', app.pkg, 'dev'], {
      cwd: ROOT,
      stdio: 'inherit',
      // pnpm is a .cmd shim on Windows, which spawn only finds through a shell.
      shell: process.platform === 'win32',
      env: childEnv(process.env, app, accessToken(app.origin), opsToken),
    })
  );

  const stopAll = () => children.forEach(child => child.kill());
  process.on('SIGINT', stopAll);
  process.on('SIGTERM', stopAll);
  // One app exiting (a port in use, a config error) stops the rest rather than
  // leaving a half-started set running.
  children.forEach(child =>
    child.on('exit', code => {
      stopAll();
      process.exitCode = process.exitCode || code || 0;
    })
  );
}

// Windows: `file://${process.argv[1]}` does not equal import.meta.url, so compare as URLs.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
