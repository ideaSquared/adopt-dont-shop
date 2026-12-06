// Writes the gateway's OpenAPI document to a committed file, so the frontend
// can generate a typed client from it without a running stack.
//
//   pnpm openapi:generate                 (repo root: writes the committed spec)
//   tsx scripts/generate-openapi.ts --out <file>   (any other path, e.g. a tmpdir)
//
// The server is built exactly as src/openapi.test.ts builds it: an in-memory
// logger, a fixed test config, and stub gRPC clients that are never called. No
// network, no database. Every client is supplied so every route registers and
// lands in the document. scripts/check-openapi-fresh.mjs runs this into a
// tmpdir and fails CI when the committed copy differs.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createLogger, memorySink } from '@adopt-dont-shop/observability';

import type { GatewayConfig } from '../src/config.js';
import { LOG_FIELDS } from '../src/logger.js';
import { createServer, type CreateServerOptions } from '../src/server.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const DEFAULT_SPEC_PATH = join(REPO_ROOT, 'packages', 'lib.api', 'openapi', 'gateway.json');

// Only the fields createServer reads at registration time matter; the gRPC
// URLs are placeholders because the clients below are injected stubs.
const SPEC_CONFIG: GatewayConfig = {
  port: 0,
  host: '127.0.0.1',
  environment: 'openapi',
  natsUrl: 'nats://localhost:4222',
  notificationsGrpcUrl: 'localhost:6001',
  authGrpcUrl: 'localhost:6002',
  petsGrpcUrl: 'localhost:6003',
  rescueGrpcUrl: 'localhost:6004',
  applicationsGrpcUrl: 'localhost:6005',
  moderationGrpcUrl: 'localhost:6007',
  matchingGrpcUrl: 'localhost:6008',
  auditGrpcUrl: 'localhost:6009',
  chatGrpcUrl: 'localhost:6006',
  cmsGrpcUrl: 'localhost:6010',
  principalSigningKey: undefined,
  metricsBearerToken: undefined,
  testTokenPeek: { enabled: false, databaseUrl: undefined },
  billing: { enabled: false, webhookSecret: undefined, devWebhookEnabled: false },
  trustProxy: false,
  storage: {
    provider: 'local',
    local: { directory: 'uploads', publicPath: '/uploads' },
    s3: {},
    maxFileSize: 1_000_000,
  },
  avScan: { host: '127.0.0.1', port: 3310, failClosed: true },
  legal: { enabled: false, docsDir: 'docs/legal' },
  config: { publicEnabled: false },
  rateLimit: { redisUrl: undefined, max: 100, timeWindow: '1 minute' },
  enquiryRateLimit: { ipMax: 200, userMax: 20 },
  erasureRateLimit: { ipMax: 5 },
  cors: { origins: ['http://localhost:3000'] },
  sentryTunnelDsn: undefined,
  maintenance: {
    filePath: '/run/maintenance-not-created-in-openapi',
    allowlistIps: [],
    bypassToken: undefined,
  },
};

// A client whose every RPC resolves to an empty message. Route registration
// never calls them; they exist so createServer registers each route group.
// `then` stays undefined so the stub is not mistaken for a promise.
const stubGrpcClient = <Client>(): Client => {
  const handler: ProxyHandler<object> = {
    get: (_target, prop) => (prop === 'then' ? undefined : () => Promise.resolve({})),
  };
  // Proxy over an empty object: TS cannot see the RPC methods it serves, and
  // it is only ever handed to route registration, which stores it.
  return new Proxy({}, handler) as Client;
};

type ClientKey = Exclude<keyof CreateServerOptions, 'config' | 'logger' | 'nats'>;

const CLIENT_KEYS: readonly ClientKey[] = [
  'notificationsClient',
  'authClient',
  'petsClient',
  'rescueClient',
  'auditClient',
  'matchingClient',
  'moderationClient',
  'applicationsClient',
  'chatClient',
  'cmsClient',
];

export const buildGatewaySpec = async (): Promise<unknown> => {
  const clients = Object.fromEntries(CLIENT_KEYS.map(key => [key, stubGrpcClient()]));
  const server = await createServer({
    config: SPEC_CONFIG,
    logger: createLogger({
      serviceName: 'service.gateway.openapi',
      fields: LOG_FIELDS,
      sink: memorySink(),
    }),
    ...clients,
  });
  try {
    await server.ready();
    return server.swagger();
  } finally {
    await server.close();
  }
};

export const serialiseSpec = (spec: unknown): string => `${JSON.stringify(spec, null, 2)}\n`;

const readOutPath = (argv: readonly string[]): string => {
  const flag = argv.indexOf('--out');
  const value = flag === -1 ? undefined : argv[flag + 1];
  return value === undefined ? DEFAULT_SPEC_PATH : resolve(value);
};

const main = async (): Promise<void> => {
  const outPath = readOutPath(process.argv.slice(2));
  const spec = await buildGatewaySpec();
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, serialiseSpec(spec));
  process.stdout.write(`Wrote ${outPath}\n`);
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
