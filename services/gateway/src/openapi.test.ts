// OpenAPI spec wiring smoke test.
//
// Scope-limited by design: we prove the @fastify/swagger plugin is
// registered, /openapi.json is reachable, the document carries the
// gateway's title, and the three routes we hand-annotated in this PR
// appear in `paths`. We deliberately DON'T deep-validate the schema —
// reviewers want signal that the wiring works, not a brittle snapshot
// that breaks every time a route picks up a new field.

import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { GatewayConfig } from './config.js';
import { createServer } from './server.js';
import { buildGatewaySpec, serialiseSpec } from '../scripts/generate-openapi.js';
import { quietLogger } from '../test/helpers/test-logger.js';

const baseConfig: GatewayConfig = {
  port: 0,
  host: '127.0.0.1',
  environment: 'test',
  // Addresses only index.ts reads to dial the real services; createServer takes
  // injected clients, so these are placeholders here.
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
  // ADS-1241: construction-only — this suite never exercises the upload
  // routes' handlers, so scanBytes() is never actually invoked.
  avScan: { host: '127.0.0.1', port: 3310, failClosed: true },
  legal: { enabled: false, docsDir: 'docs/legal' },
  config: { publicEnabled: false },
  rateLimit: { redisUrl: undefined, max: 100, timeWindow: '1 minute' },
  enquiryRateLimit: { ipMax: 200, userMax: 20 },
  erasureRateLimit: { ipMax: 5 },
  cors: { origins: ['http://localhost:3000'] },
  sentryTunnelDsn: undefined,
  maintenance: {
    filePath: '/run/maintenance-not-created-in-tests',
    allowlistIps: [],
    bypassToken: undefined,
  },
};

// Minimal stubs — we only need the route to register so its `schema`
// block lands in the OpenAPI document. The handlers are never invoked.
const stubAuthClient = {
  login: () => Promise.resolve({}),
  logout: () => Promise.resolve({}),
  refreshToken: () => Promise.resolve({}),
  getMe: () => Promise.resolve({}),
  assignRole: () => Promise.resolve({}),
  register: () => Promise.resolve({}),
  verifyEmail: () => Promise.resolve({}),
  resendVerification: () => Promise.resolve({}),
  forgotPassword: () => Promise.resolve({}),
  resetPassword: () => Promise.resolve({}),
  changePassword: () => Promise.resolve({}),
  updateAccount: () => Promise.resolve({}),
} as unknown as Parameters<typeof createServer>[0]['authClient'];

const stubPetsClient = {
  list: () => Promise.resolve({ pets: [] }),
  get: () => Promise.resolve({}),
  create: () => Promise.resolve({}),
  update: () => Promise.resolve({}),
  updateStatus: () => Promise.resolve({}),
  delete: () => Promise.resolve({}),
  getStats: () => Promise.resolve({}),
} as unknown as Parameters<typeof createServer>[0]['petsClient'];

describe('createServer — OpenAPI spec endpoint', () => {
  let server: FastifyInstance;

  beforeEach(async () => {
    server = await createServer({
      config: baseConfig,
      logger: quietLogger,
      authClient: stubAuthClient,
      petsClient: stubPetsClient,
    });
  });

  afterEach(async () => {
    await server.close();
  });

  it('serves the OpenAPI document at /openapi.json with the gateway title', async () => {
    const res = await server.inject({ method: 'GET', url: '/openapi.json' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      info: { title: string; version: string };
      paths: Record<string, unknown>;
    };
    expect(body.info.title).toBe('adopt-dont-shop gateway API');
    expect(body.info.version).toBe('1.0.0');
  });

  it('includes the representative annotated routes in paths', async () => {
    const res = await server.inject({ method: 'GET', url: '/openapi.json' });
    const body = res.json() as { paths: Record<string, unknown> };
    expect(body.paths).toHaveProperty('/api/v1/auth/login');
    expect(body.paths).toHaveProperty('/api/v1/auth/me');
    expect(body.paths).toHaveProperty('/api/v1/pets');
  });

  it('documents the health routes as needing no bearer token', async () => {
    const res = await server.inject({ method: 'GET', url: '/openapi.json' });
    const body = res.json() as {
      paths: Record<string, { get?: { security?: unknown[] } }>;
    };
    for (const path of ['/health', '/health/simple', '/health/ready']) {
      expect(body.paths[path]?.get?.security, path).toEqual([]);
    }
  });

  it('declares the bearerAuth security scheme', async () => {
    const res = await server.inject({ method: 'GET', url: '/openapi.json' });
    const body = res.json() as {
      components?: { securitySchemes?: Record<string, { type?: string; scheme?: string }> };
    };
    expect(body.components?.securitySchemes?.bearerAuth).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
  });
});

// The committed spec (packages/lib.api/openapi/gateway.json) is produced by
// scripts/generate-openapi.ts; the frontend's typed client is generated from it.
describe('buildGatewaySpec — the committed OpenAPI document', () => {
  // The document is untyped JSON; these tests read it through the slice of the
  // OpenAPI shape they assert on (casts below), as the /openapi.json tests do.
  type Spec = {
    paths: Record<
      string,
      Record<
        string,
        {
          requestBody?: {
            required?: boolean;
            content: Record<string, { schema: { properties?: object } }>;
          };
          responses: Record<string, { content?: Record<string, { schema: unknown }> }>;
        }
      >
    >;
  };

  it('registers every route group, so routes beyond pets are listed too', async () => {
    const spec = (await buildGatewaySpec()) as Spec;

    expect(spec.paths).toHaveProperty('/api/v1/pets/{id}');
    expect(spec.paths).toHaveProperty('/api/v1/pets/{id}/waitlist');
    expect(spec.paths).toHaveProperty('/api/v1/applications');
    expect(spec.paths).toHaveProperty('/api/v1/cms/content');
  });

  it('publishes the pets request and response schemas', async () => {
    const spec = (await buildGatewaySpec()) as Spec;
    const getPet = spec.paths['/api/v1/pets/{id}']?.get;
    const status = spec.paths['/api/v1/pets/{id}/status']?.post;

    expect(getPet?.responses['200']?.content?.['application/json']?.schema).toMatchObject({
      required: ['success', 'data'],
      properties: { data: { required: ['pet_id', 'name', 'created_at', 'updated_at'] } },
    });
    expect(status?.requestBody?.content['application/json']?.schema).toMatchObject({
      required: ['toStatus'],
      properties: { toStatus: { type: 'string' }, reason: { type: 'string' } },
    });
  });

  it('publishes the DELETE pet body as optional, with the reason field', async () => {
    const spec = (await buildGatewaySpec()) as Spec;
    const deletePet = spec.paths['/api/v1/pets/{id}']?.delete;

    expect(deletePet?.requestBody).toMatchObject({
      required: false,
      content: {
        'application/json': { schema: { properties: { reason: { type: 'string' } } } },
      },
    });
    expect(deletePet).not.toHaveProperty('x-optional-body');
  });

  it('keeps every other request body required', async () => {
    const spec = (await buildGatewaySpec()) as Spec;
    const status = spec.paths['/api/v1/pets/{id}/status']?.post;

    expect(status?.requestBody).toMatchObject({ required: true });
  });

  it('publishes the pet view enums as the lowercase proto tokens petToView emits', async () => {
    const spec = (await buildGatewaySpec()) as Spec;
    const schema = spec.paths['/api/v1/pets/{id}']?.get?.responses['200']?.content?.[
      'application/json'
    ]?.schema as { properties: { data: { properties: Record<string, { enum?: string[] }> } } };
    const view = schema.properties.data.properties;

    expect(view.status?.enum).toEqual([
      'available',
      'pending',
      'adopted',
      'foster',
      'medical_hold',
      'behavioral_hold',
      'not_available',
      'deceased',
    ]);
    expect(view.gender?.enum).toEqual(['male', 'female', 'unknown']);
  });

  // Builds the whole gateway spec twice. One build takes up to 4.6 s on a
  // loaded CI runner, so two overran Vitest's 10 s default.
  it('is deterministic, so the drift check only fails on a real change', async () => {
    const first = serialiseSpec(await buildGatewaySpec());
    const second = serialiseSpec(await buildGatewaySpec());

    expect(second).toBe(first);
  }, 60_000);
});
