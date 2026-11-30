#!/usr/bin/env node
/**
 * Staging access guard for the shared edge gateway.
 *
 * Staging is private. Its vhosts in deploy/gateway/nginx.conf listen only on
 * an internal port that the host does not publish; the Cloudflare Tunnel
 * (cloudflared, on the staging Docker network) is the only way in, and
 * Cloudflare Access decides who may use it (docs/infrastructure/STAGING-SETUP.md,
 * "Who can see staging"). A staging vhost on a public port, or the internal
 * port published on the host, would let anyone skip Access; this check fails
 * CI when that happens.
 *
 * Run via `node scripts/check-gateway-staging-access.mjs` or
 * `pnpm check:gateway-staging-access` (wired into `ci:local` and CI).
 */
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONF_PATH = 'deploy/gateway/nginx.conf';
const COMPOSE_PATHS = [
  'deploy/gateway/docker-compose.gateway.yml',
  'deploy/gateway/docker-compose.gateway.staging.yml',
];
// The port cloudflared reaches the staging vhosts on (the tunnel's Service URL).
const TUNNEL_PORT = '8080';

const stripComments = text => text.replace(/#.*$/gm, '');

const serverBlocks = text => stripComments(text).split(/\n(?=\s*server\s*\{)/);

const serverNames = block => {
  const match = block.match(/server_name\s+([^;]+);/);
  return match ? match[1].trim().split(/\s+/) : [];
};

// The port of each `listen`, with or without an address: `listen 443`, `listen [::]:443`, `listen 0.0.0.0:443`.
const listenPorts = block =>
  [...block.matchAll(/listen\s+(?:\S*:)?(\d+)\b/g)].map(([, port]) => port);

export function findPubliclyServedStagingHosts(text) {
  return serverBlocks(text)
    .filter(block => listenPorts(block).some(port => port !== TUNNEL_PORT))
    .flatMap(serverNames)
    .filter(name => name.startsWith('staging'));
}

// A compose `ports:` entry whose container side is the tunnel port: '8080:8080', "127.0.0.1:9000:8080", 8443:8080/tcp.
const PUBLISHED_TUNNEL_PORT = new RegExp(
  `^\\s*-\\s*['"]?[\\d.:]*:${TUNNEL_PORT}(?:/\\w+)?['"]?\\s*$`,
  'm'
);

export function publishesTunnelPort(composeText) {
  return PUBLISHED_TUNNEL_PORT.test(stripComments(composeText));
}

function main() {
  const publicHosts = findPubliclyServedStagingHosts(readFileSync(join(ROOT, CONF_PATH), 'utf8'));
  const publishing = COMPOSE_PATHS.filter(path =>
    publishesTunnelPort(readFileSync(join(ROOT, path), 'utf8'))
  );

  if (publicHosts.length === 0 && publishing.length === 0) {
    console.log(`OK — every staging vhost in ${CONF_PATH} is reachable only through the tunnel.`);
    return;
  }

  publicHosts.forEach(host =>
    console.error(`${CONF_PATH}: ${host} must listen only on ${TUNNEL_PORT} (the tunnel port)`)
  );
  publishing.forEach(path =>
    console.error(`${path}: must not publish port ${TUNNEL_PORT}; only cloudflared may reach it`)
  );
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
