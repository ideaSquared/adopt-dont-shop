import { type FastifyInstance } from 'fastify';
import Redis from 'ioredis';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { captureError, createLogger, memorySink } from '@adopt-dont-shop/observability';

import type { GatewayConfig } from './config.js';
import { signStripePayload } from './billing/stripe-signature.js';
import { LOG_FIELDS } from './logger.js';
import { createServer } from './server.js';

vi.mock('@adopt-dont-shop/observability', async importOriginal => ({
  ...(await importOriginal<typeof import('@adopt-dont-shop/observability')>()),
  captureError: vi.fn(),
}));

// Quiet logger so the test output stays readable; log assertions use their own memory sink.
const makeLogger = () => {
  const sink = memorySink();
  return {
    logger: createLogger({ serviceName: 'test', fields: LOG_FIELDS, sink }),
    events: sink.events,
  };
};
const quietLogger = makeLogger().logger;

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
  // ADS-1241: construction-only — no test in this suite exercises the
  // upload routes, so scanBytes() is never actually invoked.
  avScan: { host: '127.0.0.1', port: 3310, failClosed: true },
  // Gateway-folded surfaces — disabled by default in tests; specific
  // suites that exercise them flip the flag (and pass docsDir) inline.
  legal: { enabled: false, docsDir: 'docs/legal' },
  config: { publicEnabled: false },
  // Rate-limit: no Redis in tests, low cap so we can hit 429 quickly.
  rateLimit: { redisUrl: undefined, max: 100, timeWindow: '1 minute' },
  enquiryRateLimit: { ipMax: 200, userMax: 20 },
  erasureRateLimit: { ipMax: 5 },
  cors: { origins: ['http://localhost:3000'] },
  sentryTunnelDsn: undefined,
  // ADS-1325: maintenance-mode file check defaults to "off" — no test in
  // this suite creates the file, so fileExists() (real node:fs.existsSync)
  // never finds it.
  maintenance: {
    filePath: '/run/maintenance-not-created-in-tests',
    allowlistIps: [],
    bypassToken: undefined,
  },
};

describe('createServer — health endpoint', () => {
  let server: FastifyInstance;

  beforeEach(async () => {
    server = await createServer({ config: baseConfig, logger: quietLogger });
  });

  afterEach(async () => {
    await server.close();
  });

  it('responds to GET /health/simple with status ok', async () => {
    const res = await server.inject({ method: 'GET', url: '/health/simple' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: 'ok',
      service: 'service.gateway',
      environment: 'test',
    });
  });

  it('responds to GET /health with status ok', async () => {
    const res = await server.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('keeps answering GET /health when a dependency is down (liveness only)', async () => {
    const nats = { isClosed: () => true } as unknown as import('nats').NatsConnection;
    const degraded = await createServer({ config: baseConfig, logger: quietLogger, nats });
    try {
      const res = await degraded.inject({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'ok' });
    } finally {
      await degraded.close();
    }
  });

  it('surfaces the configured environment in the health payload', async () => {
    const stagingServer = await createServer({
      config: { ...baseConfig, environment: 'staging' },
      logger: quietLogger,
    });
    try {
      const res = await stagingServer.inject({ method: 'GET', url: '/health/simple' });
      expect(res.json()).toMatchObject({ environment: 'staging' });
    } finally {
      await stagingServer.close();
    }
  });
});

describe('createServer — /health/ready readiness probe', () => {
  it('is ready with no checks when NATS is not wired (tests / degraded boot)', async () => {
    const server = await createServer({ config: baseConfig, logger: quietLogger });
    try {
      const res = await server.inject({ method: 'GET', url: '/health/ready' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ status: 'ok', service: 'service.gateway', checks: {} });
    } finally {
      await server.close();
    }
  });

  it('is ready when the NATS connection is open', async () => {
    const nats = { isClosed: () => false } as unknown as import('nats').NatsConnection;
    const server = await createServer({ config: baseConfig, logger: quietLogger, nats });
    try {
      const res = await server.inject({ method: 'GET', url: '/health/ready' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ status: 'ok', checks: { nats: 'ok' } });
    } finally {
      await server.close();
    }
  });

  it('returns 503 degraded when the NATS connection has closed', async () => {
    const nats = { isClosed: () => true } as unknown as import('nats').NatsConnection;
    const server = await createServer({ config: baseConfig, logger: quietLogger, nats });
    try {
      const res = await server.inject({ method: 'GET', url: '/health/ready' });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ status: 'degraded', checks: { nats: 'error' } });
    } finally {
      await server.close();
    }
  });

  // ADS-1327: the rate-limit Redis client doubles as a readiness dependency
  // (see the comment above registerReadinessRoute in server.ts). It's wired
  // as `redisOptional` — reported under the `redis` check name but never
  // gates `ok` — so a PING failure must be visible without pulling the
  // gateway out of rotation, matching the rate-limiter's own fail-open
  // (skipOnError) posture and the WS-adapter Redis health precedent
  // (index.ts's socket-adapter gauge, also non-gating).
  //
  // Both tests fake ioredis's connect()/ping() on the real `Redis` class
  // instead of pointing at a live Redis, matching this suite's existing
  // preference for not depending on a running Redis in unit tests (see
  // 'Redis-down degraded mode' below). connect() is faked so the client
  // is wired in as a readiness dependency without ever dialing the (bogus)
  // URL; every other Redis command a real request touches — e.g. the
  // global rate-limit plugin's own store — fails fast against the
  // never-really-connected client and is absorbed by skipOnError, exactly
  // as the 'Redis-down degraded mode' test below already proves.
  it('reports the rate-limit redis check as ok when PING succeeds', async () => {
    const connectSpy = vi.spyOn(Redis.prototype, 'connect').mockResolvedValue(undefined);
    const pingSpy = vi.spyOn(Redis.prototype, 'ping').mockResolvedValue('PONG');
    try {
      const server = await createServer({
        config: {
          ...baseConfig,
          rateLimit: { redisUrl: 'redis://127.0.0.1:19999', max: 100, timeWindow: '1 minute' },
        },
        logger: quietLogger,
      });
      try {
        const res = await server.inject({ method: 'GET', url: '/health/ready' });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ status: 'ok', checks: { redis: 'ok' } });
      } finally {
        await server.close();
      }
    } finally {
      connectSpy.mockRestore();
      pingSpy.mockRestore();
    }
  });

  it('reports the redis check as an error but stays ready (200) when PING fails', async () => {
    const connectSpy = vi.spyOn(Redis.prototype, 'connect').mockResolvedValue(undefined);
    const pingSpy = vi.spyOn(Redis.prototype, 'ping').mockRejectedValue(new Error('ECONNREFUSED'));
    try {
      const server = await createServer({
        config: {
          ...baseConfig,
          rateLimit: { redisUrl: 'redis://127.0.0.1:19999', max: 100, timeWindow: '1 minute' },
        },
        logger: quietLogger,
      });
      try {
        const res = await server.inject({ method: 'GET', url: '/health/ready' });
        // Non-gating: a Redis blip must not pull the gateway out of rotation.
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ status: 'ok', checks: { redis: 'error' } });
      } finally {
        await server.close();
      }
    } finally {
      connectSpy.mockRestore();
      pingSpy.mockRestore();
    }
  });
});

// Phase 11: the residual service.backend monolith is gone. Anything
// under /api/* that isn't owned by an extracted service must 404 — no
// silent fallthrough to a backend that doesn't exist.
describe('createServer — /api/* fallback', () => {
  let server: FastifyInstance;
  afterEach(async () => {
    await server?.close();
  });

  it('404s unknown /api/* paths', async () => {
    server = await createServer({ config: baseConfig, logger: quietLogger });
    const res = await server.inject({ method: 'GET', url: '/api/some/unknown/path' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found' });
  });

  it('404s unknown /api/* paths for POST too', async () => {
    server = await createServer({ config: baseConfig, logger: quietLogger });
    const res = await server.inject({
      method: 'POST',
      url: '/api/another/missing/path',
      payload: {},
    });
    expect(res.statusCode).toBe(404);
  });

  it('does NOT intercept paths outside /api/* — health endpoint stays local', async () => {
    server = await createServer({ config: baseConfig, logger: quietLogger });
    const res = await server.inject({ method: 'GET', url: '/health/simple' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ service: 'service.gateway' });
  });

  // An unmatched request path is attacker- and user-controlled: it can carry an email, a name or a
  // token, so the warn log never carries any part of it (ADS-972).
  it.each([
    '/api/v1/users/alex@example.com',
    '/api/v1/users/alex%40example.com',
    '/api/v1/rescues/alex',
    '/api/pets/bob',
    '/api/some/unknown/path?resetToken=super-secret',
  ])('logs the unmatched-route warn without any part of %s', async url => {
    const { logger, events } = makeLogger();
    server = await createServer({ config: baseConfig, logger });
    await server.inject({ method: 'GET', url });
    // Boot logs its own warnings (e.g. "REDIS_URL not set") before any request is injected.
    const event = events.find(e => e.message === 'unmatched API route');
    // The request id is the gateway-minted UUID: every line logged during a request carries it.
    expect(event?.meta).toEqual({
      method: 'GET',
      route: 'unmatched',
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    const logged = JSON.stringify(event);
    for (const leak of ['alex', 'bob', 'super-secret', 'example.com', 'unknown']) {
      expect(logged).not.toContain(leak);
    }
  });
});

// ADS-972: the global error handler's 'request failed' log must not carry a
// query string either — same reasoning as the unmatched-route warn above.
describe('createServer — error handler URL logging', () => {
  let server: FastifyInstance;
  afterEach(async () => {
    await server?.close();
  });

  it('logs the request-failed error without the query string', async () => {
    const { logger, events } = makeLogger();
    server = await createServer({ config: baseConfig, logger });
    // Malformed JSON body triggers Fastify's default JSON body parser to
    // throw before the route handler runs, which lands in setErrorHandler.
    const res = await server.inject({
      method: 'POST',
      url: '/api/some/path?resetToken=super-secret',
      headers: { 'content-type': 'application/json' },
      payload: 'not-json',
    });
    expect(res.statusCode).toBe(400);
    const event = events.find(e => e.message === 'request failed');
    expect(event?.meta).toMatchObject({ method: 'POST' });
    expect(JSON.stringify(event)).not.toContain('super-secret');
  });
});

describe('createServer — /metrics endpoint', () => {
  let server: FastifyInstance;
  afterEach(async () => {
    await server?.close();
  });

  it('exposes Prometheus metrics with http_request_duration_seconds', async () => {
    server = await createServer({ config: baseConfig, logger: quietLogger });
    await server.inject({ method: 'GET', url: '/health/simple' });
    const res = await server.inject({ method: 'GET', url: '/metrics' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('http_request_duration_seconds');
  });
});

describe('createServer — x-request-id', () => {
  let server: FastifyInstance;
  afterEach(async () => {
    await server?.close();
  });

  it('echoes the inbound x-request-id header on the response', async () => {
    server = await createServer({ config: baseConfig, logger: quietLogger });
    const res = await server.inject({
      method: 'GET',
      url: '/health/simple',
      headers: { 'x-request-id': 'gw-test-id-1234' },
    });
    expect(res.headers['x-request-id']).toBe('gw-test-id-1234');
  });

  it('mints a request id and returns it when the caller sends none', async () => {
    server = await createServer({ config: baseConfig, logger: quietLogger });
    const res = await server.inject({ method: 'GET', url: '/health/simple' });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('lets a cross-origin app read the x-request-id response header', async () => {
    server = await createServer({ config: baseConfig, logger: quietLogger });
    const res = await server.inject({
      method: 'GET',
      url: '/health/simple',
      headers: { origin: 'http://localhost:3000' },
    });
    expect(res.headers['access-control-expose-headers']).toContain('x-request-id');
  });
});

describe('createServer — error reports carry the request id', () => {
  let server: FastifyInstance;
  afterEach(async () => {
    vi.mocked(captureError).mockReset();
    await server?.close();
  });

  it('reports a route that throws, tagged with the id returned to the caller', async () => {
    const { logger, events } = makeLogger();
    server = await createServer({ config: baseConfig, logger });
    const boom = new Error('kaboom');
    server.get('/test-only/boom', async () => {
      throw boom;
    });

    const res = await server.inject({ method: 'GET', url: '/test-only/boom' });

    expect(res.statusCode).toBe(500);
    const requestId = res.headers['x-request-id'];
    expect(typeof requestId).toBe('string');
    expect(captureError).toHaveBeenCalledWith(boom, requestId);
    expect(events.find(e => e.message === 'request failed')?.meta).toMatchObject({ requestId });
  });

  it('does not report caller errors (4xx)', async () => {
    server = await createServer({ config: baseConfig, logger: quietLogger });
    const res = await server.inject({
      method: 'POST',
      url: '/api/some/path',
      headers: { 'content-type': 'application/json' },
      payload: 'not-json',
    });
    expect(res.statusCode).toBe(400);
    expect(captureError).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Rate-limit behaviour
// ---------------------------------------------------------------------------
//
// Global blanket limit: a client hitting any route beyond the cap gets 429
// with the standard rate-limit headers.
//
// Per-route override: auth login is capped at 10/min (tighter than 100/min),
// so it should 429 after 10 requests.
//
// Redis-down degraded mode: createServer must succeed and serve requests
// when the Redis URL is unreachable; the in-memory fallback keeps the gateway
// alive (skipOnError behaviour).
//
// Note: these tests use the in-memory store (no Redis dependency) by leaving
// redisUrl undefined. The Redis-path is covered by the "unreachable Redis"
// test which supplies an invalid URL and verifies the gateway still starts.

describe('createServer — global rate limit', () => {
  let server: FastifyInstance;

  afterEach(async () => {
    await server?.close();
  });

  it('returns 429 when a client exceeds the global cap', async () => {
    // Use a very tight cap (max: 2) so we can test quickly without many requests.
    server = await createServer({
      config: { ...baseConfig, rateLimit: { redisUrl: undefined, max: 2, timeWindow: '1 minute' } },
      logger: quietLogger,
    });

    const hit = async () => server.inject({ method: 'GET', url: '/health/simple' });
    const r1 = await hit();
    const r2 = await hit();
    const r3 = await hit();

    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r3.statusCode).toBe(429);
  });

  it('includes x-ratelimit-* headers on a non-limited response', async () => {
    server = await createServer({
      config: {
        ...baseConfig,
        rateLimit: { redisUrl: undefined, max: 10, timeWindow: '1 minute' },
      },
      logger: quietLogger,
    });
    const res = await server.inject({ method: 'GET', url: '/health/simple' });
    expect(res.statusCode).toBe(200);
    expect(res.headers).toHaveProperty('x-ratelimit-limit');
    expect(res.headers).toHaveProperty('x-ratelimit-remaining');
  });

  it('includes retry-after header in the 429 response', async () => {
    server = await createServer({
      config: { ...baseConfig, rateLimit: { redisUrl: undefined, max: 1, timeWindow: '1 minute' } },
      logger: quietLogger,
    });
    await server.inject({ method: 'GET', url: '/health/simple' });
    const res = await server.inject({ method: 'GET', url: '/health/simple' });
    expect(res.statusCode).toBe(429);
    expect(res.headers).toHaveProperty('retry-after');
  });
});

// Minimal login-capable auth client stub, shared by every describe block
// below that needs a real /api/v1/auth/login round trip through createServer
// (as opposed to the domain-route-registration smoke tests further down,
// which only need a single method wired).
function makeLoginAuthClient(): Parameters<typeof createServer>[0]['authClient'] {
  return {
    login: () =>
      Promise.resolve({
        user: {
          userId: 'u1',
          email: 'a@b.com',
          userType: 0,
          status: 0,
          emailVerified: false,
          phoneVerified: false,
          twoFactorEnabled: false,
          createdAt: '',
          updatedAt: '',
        },
        tokens: {
          accessToken: 'at',
          refreshToken: 'rt',
          accessExpiresAt: '',
          refreshExpiresAt: '',
        },
        permissions: [],
      }),
    logout: () => Promise.resolve({ success: true }),
    refreshToken: () =>
      Promise.resolve({
        tokens: { accessToken: '', refreshToken: '', accessExpiresAt: '', refreshExpiresAt: '' },
      }),
    validateToken: () => Promise.resolve({ userId: 'u1', role: 0, permissions: [] }),
    getMe: () =>
      Promise.resolve({
        user: {
          userId: 'u1',
          email: 'a@b.com',
          userType: 0,
          status: 0,
          emailVerified: false,
          phoneVerified: false,
          twoFactorEnabled: false,
          createdAt: '',
          updatedAt: '',
        },
        permissions: [],
      }),
    assignRole: () => Promise.resolve({ success: true }),
    register: () => Promise.resolve({ userId: 'u1', message: 'ok' }),
    verifyEmail: () => Promise.resolve({ success: true }),
    resendVerification: () => Promise.resolve({ success: true }),
    forgotPassword: () => Promise.resolve({ success: true, message: '' }),
    resetPassword: () => Promise.resolve({ success: true, message: '' }),
    changePassword: () => Promise.resolve({ success: true, message: '' }),
    updateAccount: () =>
      Promise.resolve({
        user: {
          userId: 'u1',
          email: 'a@b.com',
          userType: 0,
          status: 0,
          emailVerified: false,
          phoneVerified: false,
          twoFactorEnabled: false,
          createdAt: '',
          updatedAt: '',
        },
      }),
    close: () => undefined,
  } as unknown as Parameters<typeof createServer>[0]['authClient'];
}

// Minimal invitation-accept-capable client stubs (ADS-961) — only the
// methods registerInvitationAcceptRoutes actually calls on a happy path.
function makeInvitationAcceptClients(): {
  authClient: Parameters<typeof createServer>[0]['authClient'];
  rescueClient: Parameters<typeof createServer>[0]['rescueClient'];
} {
  const authClient = {
    provisionInvitedUser: () => Promise.resolve({ user: { userId: 'usr-invited' } }),
    close: () => undefined,
  } as unknown as Parameters<typeof createServer>[0]['authClient'];
  const rescueClient = {
    getInvitationByToken: () =>
      Promise.resolve({ invitation: { email: 'invitee@example.com', rescueId: 'rsc-1' } }),
    acceptInvitation: () =>
      Promise.resolve({ staffMember: { userId: 'usr-invited', rescueId: 'rsc-1' } }),
    close: () => undefined,
  } as unknown as Parameters<typeof createServer>[0]['rescueClient'];
  return { authClient, rescueClient };
}

describe('createServer — public rescue sign-up (POST /api/v1/rescues/register)', () => {
  let server: FastifyInstance;

  afterEach(async () => {
    await server?.close();
  });

  it('lets an anonymous visitor through the authenticate hook (no 401)', async () => {
    const authClient = {
      registerRescueOwner: () => Promise.resolve({ user: { userId: 'usr-owner' } }),
      close: () => undefined,
    } as unknown as Parameters<typeof createServer>[0]['authClient'];
    const rescueClient = {
      registerRescue: () =>
        Promise.resolve({
          rescue: { rescueId: 'rsc-1', name: 'Happy Tails', status: 1, settingsJson: '{}' },
        }),
      close: () => undefined,
    } as unknown as Parameters<typeof createServer>[0]['rescueClient'];
    server = await createServer({
      config: {
        ...baseConfig,
        rateLimit: { redisUrl: undefined, max: 100, timeWindow: '1 minute' },
      },
      logger: quietLogger,
      authClient,
      rescueClient,
    });

    const res = await server.inject({
      method: 'POST',
      url: '/api/v1/rescues/register',
      payload: {
        firstName: 'Rae',
        lastName: 'Scue',
        email: 'owner@example.com',
        password: 'BehaviourTest123!',
        name: 'Happy Tails',
        rescueEmail: 'hello@happytails.org',
        address: '1 Rescue Lane',
        city: 'London',
        postcode: 'SW1A 1AA',
        country: 'GB',
      },
    });

    expect(res.statusCode).toBe(201);
  });
});

describe('createServer — per-route rate limit override (auth login)', () => {
  let server: FastifyInstance;

  const authClient = makeLoginAuthClient();

  afterEach(async () => {
    await server?.close();
  });

  it('per-route override (login max=10) is tighter than global max=100', async () => {
    // The global limit is set to 100; login's per-route override is 10.
    // We send 11 requests and expect the 11th to be 429.
    server = await createServer({
      config: {
        ...baseConfig,
        rateLimit: { redisUrl: undefined, max: 100, timeWindow: '1 minute' },
      },
      logger: quietLogger,
      authClient,
    });

    const postLogin = () =>
      server.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'a@b.com', password: 'pw' },
      });

    let lastStatus = 0;
    for (let i = 0; i < 11; i++) {
      const r = await postLogin();
      lastStatus = r.statusCode;
    }
    // The 11th request must have been rate-limited (login cap is 10/min).
    expect(lastStatus).toBe(429);
  });
});

// ADS-915: nginx now overwrites (not appends to) X-Forwarded-For at the
// public edge, and the gateway trusts exactly one hop (trustProxy: 1) —
// matching that single-nginx-hop topology. A client-supplied XFF entry
// beyond that one trusted hop must NOT be able to rotate req.ip and reset
// the per-IP login limiter.
describe('createServer — X-Forwarded-For trust boundary (ADS-915)', () => {
  let server: FastifyInstance;

  afterEach(async () => {
    await server?.close();
  });

  it('does not let a rotating client-supplied XFF prefix bypass the per-IP login limiter', async () => {
    server = await createServer({
      config: {
        ...baseConfig,
        trustProxy: true,
        rateLimit: { redisUrl: undefined, max: 100, timeWindow: '1 minute' },
      },
      logger: quietLogger,
      authClient: makeLoginAuthClient(),
    });

    // The rightmost entry (9.9.9.9) models what a correctly-configured nginx
    // sets — constant across requests. The leftmost entry rotates per
    // request, modelling an attacker who controls the client-supplied part
    // of the header. With trustProxy bounded to 1 hop, only the rightmost
    // entry may influence req.ip, so every request must resolve to the same
    // client and the limiter must still trip at the 11th request.
    const postLogin = (attackerClaimedIp: string) =>
      server.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { 'x-forwarded-for': `${attackerClaimedIp}, 9.9.9.9` },
        payload: { email: 'a@b.com', password: 'pw' },
      });

    let lastStatus = 0;
    for (let i = 0; i < 11; i++) {
      const r = await postLogin(`10.0.0.${i}`);
      lastStatus = r.statusCode;
    }
    expect(lastStatus).toBe(429);
  });

  // ADS-1365: the HTTP path now follows the same config.trustProxy flag as the
  // WebSocket handshake. A gateway that is reachable without nginx in front
  // (internal LB, debug run) must not believe a client-supplied header.
  const postLoginsWithRotatingXff = async (trustProxy: boolean): Promise<number[]> => {
    server = await createServer({
      config: {
        ...baseConfig,
        trustProxy,
        rateLimit: { redisUrl: undefined, max: 100, timeWindow: '1 minute' },
      },
      logger: quietLogger,
      authClient: makeLoginAuthClient(),
    });

    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await server.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { 'x-forwarded-for': `10.0.0.${i}` },
        // A distinct email per request keeps the per-email cap (5/5min) out of
        // the way so only the per-IP cap (10/min) can produce a 429 here.
        payload: { email: `user${i}@example.com`, password: 'pw' },
      });
      statuses.push(res.statusCode);
    }
    return statuses;
  };

  it('ignores X-Forwarded-For and limits on the socket address when trustProxy is off (ADS-1365)', async () => {
    const statuses = await postLoginsWithRotatingXff(false);

    // Every request shares the one socket peer, so the 11th trips the login cap
    // even though each request claims a different client IP.
    expect(statuses[10]).toBe(429);
  });

  it('buckets per proxy-reported client when trustProxy is on (ADS-1365)', async () => {
    const statuses = await postLoginsWithRotatingXff(true);

    // Behind nginx each distinct X-Forwarded-For is a distinct client, so no
    // single bucket reaches the cap — real users must not share one limiter.
    expect(statuses).not.toContain(429);
  });
});

describe('createServer — Redis-down degraded mode', () => {
  let server: FastifyInstance;

  afterEach(async () => {
    await server?.close();
  });

  it('starts successfully and serves requests when Redis is unreachable', async () => {
    // Supply an unreachable Redis URL. The gateway must still boot and
    // handle requests (skipOnError fallback to in-memory store).
    server = await createServer({
      config: {
        ...baseConfig,
        rateLimit: {
          redisUrl: 'redis://127.0.0.1:19999', // nothing listening here
          max: 100,
          timeWindow: '1 minute',
        },
      },
      logger: quietLogger,
    });

    const res = await server.inject({ method: 'GET', url: '/health/simple' });
    expect(res.statusCode).toBe(200);
  });
});

describe('createServer — Prometheus rate-limit counter', () => {
  it('exposes gateway_rate_limit_hits_total metric after a rejection', async () => {
    // Tight limit so we can trigger the counter without many requests.
    const server = await createServer({
      config: { ...baseConfig, rateLimit: { redisUrl: undefined, max: 1, timeWindow: '1 minute' } },
      logger: quietLogger,
    });
    try {
      // Use up the 1-request limit.
      await server.inject({ method: 'GET', url: '/health/simple' });
      // This should 429 and increment the counter.
      const limited = await server.inject({ method: 'GET', url: '/health/simple' });
      expect(limited.statusCode).toBe(429);

      const metrics = await server.inject({ method: 'GET', url: '/metrics' });
      expect(metrics.body).toContain('gateway_rate_limit_hits_total');
    } finally {
      await server.close();
    }
  });

  it('exposes gateway_login_email_ratelimit_trips_total metric after a per-email login trip (ADS-916)', async () => {
    const server = await createServer({
      config: {
        ...baseConfig,
        trustProxy: true,
        rateLimit: { redisUrl: undefined, max: 100, timeWindow: '1 minute' },
      },
      logger: quietLogger,
      authClient: makeLoginAuthClient(),
    });
    try {
      const postLogin = (ip: string) =>
        server.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          headers: { 'x-forwarded-for': ip },
          payload: { email: 'victim@example.com', password: 'guess' },
        });

      // The per-email login cap is 5/5min — spread across distinct IPs so
      // the per-IP limiter (10/min) doesn't trip first.
      for (let i = 0; i < 5; i++) {
        await postLogin(`20.0.0.${i}`);
      }
      const sixth = await postLogin('20.0.0.99');
      expect(sixth.statusCode).toBe(429);

      const metrics = await server.inject({ method: 'GET', url: '/metrics' });
      expect(metrics.body).toContain('gateway_login_email_ratelimit_trips_total');
    } finally {
      await server.close();
    }
  });

  it('exposes gateway_invitation_accept_ratelimit_trips_total metric after a per-token trip (ADS-961)', async () => {
    const { authClient, rescueClient } = makeInvitationAcceptClients();
    const server = await createServer({
      config: {
        ...baseConfig,
        trustProxy: true,
        rateLimit: { redisUrl: undefined, max: 100, timeWindow: '1 minute' },
      },
      logger: quietLogger,
      authClient,
      rescueClient,
    });
    try {
      const postAccept = (ip: string) =>
        server.inject({
          method: 'POST',
          url: '/api/v1/invitations/accept',
          headers: { 'x-forwarded-for': ip },
          payload: {
            token: 'shared-guessed-token',
            password: 'hunter22',
            firstName: 'Jo',
            lastName: 'Bloggs',
          },
        });

      // The per-token cap is 5/5min — spread across distinct IPs so the
      // per-IP limiter (10/min) doesn't trip first.
      for (let i = 0; i < 5; i++) {
        await postAccept(`21.0.0.${i}`);
      }
      const sixth = await postAccept('21.0.0.99');
      expect(sixth.statusCode).toBe(429);

      const metrics = await server.inject({ method: 'GET', url: '/metrics' });
      expect(metrics.body).toContain('gateway_invitation_accept_ratelimit_trips_total');
    } finally {
      await server.close();
    }
  });
});

// ADS-1421: the GDPR erasure route's per-principal cap used to be a
// `config.rateLimit.keyGenerator` reading `x-user-id` — but that runs at
// onRequest, BEFORE registerAuthenticate's onRequest hook (registered
// later) strips a client-forged x-user-id and re-stamps the validated
// principal. These tests exercise the full chain (authenticate + the
// erasure route) to prove the fix: a preHandler-based cap, which always
// runs after every onRequest hook, so it only ever sees the real principal.
describe('createServer — GDPR erasure route per-principal rate limit (ADS-1421)', () => {
  function makeErasureAuthClient(): Parameters<typeof createServer>[0]['authClient'] {
    return {
      // Test convenience: the bearer token IS the resulting userId, so a
      // test can pick which "real" authenticated user a request is by
      // choosing the token — independent of whatever x-user-id the caller
      // also sends (which authenticate.ts strips before this ever matters).
      validateToken: (req: { accessToken: string }) =>
        Promise.resolve({
          principal: { userId: req.accessToken, roles: [1], permissions: [], rescueId: '' },
        }),
      verifyCredentials: () => Promise.resolve({ verified: true, twoFactorRequired: false }),
      checkSelfErasure: () => Promise.resolve({ allowed: true, blockedReason: '' }),
      getMe: () => Promise.resolve({ user: { email: 'erased@example.com' } }),
      close: () => undefined,
    } as unknown as Parameters<typeof createServer>[0]['authClient'];
  }

  function makeErasureRescueClient(): Parameters<typeof createServer>[0]['rescueClient'] {
    return {
      checkSelfErasure: () => Promise.resolve({ allowed: true, blockedReason: '' }),
      close: () => undefined,
    } as unknown as Parameters<typeof createServer>[0]['rescueClient'];
  }

  function makeErasureNats(): import('nats').NatsConnection {
    return {
      isClosed: () => false,
      jetstream: () => ({
        publish: () => Promise.resolve({ stream: 'DOMAIN_EVENTS', seq: 1, duplicate: false }),
      }),
    } as unknown as import('nats').NatsConnection;
  }

  let server: FastifyInstance;

  beforeEach(async () => {
    server = await createServer({
      config: { ...baseConfig, trustProxy: true },
      logger: quietLogger,
      authClient: makeErasureAuthClient(),
      rescueClient: makeErasureRescueClient(),
      nats: makeErasureNats(),
    });
  });

  afterEach(async () => {
    await server.close();
  });

  const postErasure = (bearerToken: string, ip: string, forgedUserId?: string) =>
    server.inject({
      method: 'POST',
      url: '/api/v1/users/me/erasure-request',
      headers: {
        authorization: `Bearer ${bearerToken}`,
        'x-forwarded-for': ip,
        ...(forgedUserId ? { 'x-user-id': forgedUserId } : {}),
      },
      payload: { password: 'hunter2' },
    });

  it('keeps the strict per-IP backstop of 5 an hour by default', async () => {
    // Different principals, so only the per-IP cap can trip.
    for (let i = 0; i < 5; i++) {
      const res = await postErasure(`ip-user-${i}`, '50.0.0.1');
      expect(res.statusCode).toBe(202);
    }
    const sixth = await postErasure('ip-user-5', '50.0.0.1');
    expect(sixth.statusCode).toBe(429);
  });

  it('lifts the per-IP backstop when config.erasureRateLimit.ipMax is raised (e2e stack)', async () => {
    const lifted = await createServer({
      config: { ...baseConfig, trustProxy: true, erasureRateLimit: { ipMax: 100 } },
      logger: quietLogger,
      authClient: makeErasureAuthClient(),
      rescueClient: makeErasureRescueClient(),
      nats: makeErasureNats(),
    });
    try {
      for (let i = 0; i < 6; i++) {
        const res = await lifted.inject({
          method: 'POST',
          url: '/api/v1/users/me/erasure-request',
          headers: { authorization: `Bearer e2e-user-${i}`, 'x-forwarded-for': '60.0.0.1' },
          payload: { password: 'hunter2' },
        });
        expect(res.statusCode).toBe(202);
      }
    } finally {
      await lifted.close();
    }
  });

  it('enforces the per-principal cap even when the client forges a rotating x-user-id from a rotating IP', async () => {
    // Same real principal every time (same bearer token), but each request
    // forges a DIFFERENT x-user-id and uses a DIFFERENT source IP — exactly
    // what the bug let an attacker do to mint a fresh bucket per request.
    // A distinct IP per request also keeps every individual IP's own count
    // under its 5/hour backstop, so a 429 here can only come from the
    // per-principal preHandler.
    for (let i = 0; i < 5; i++) {
      const res = await postErasure('victim-token', `30.0.0.${i}`, `forged-user-${i}`);
      expect(res.statusCode).toBe(202);
    }
    const sixth = await postErasure('victim-token', '30.0.0.99', 'forged-user-99');
    expect(sixth.statusCode).toBe(429);
  });

  it('does not share a bucket between two different authenticated users on the same IP', async () => {
    // Exhaust alice's per-principal cap, rotating IPs so no single IP's own
    // backstop trips first.
    for (let i = 0; i < 5; i++) {
      const res = await postErasure('alice', `40.0.0.${i}`);
      expect(res.statusCode).toBe(202);
    }
    const aliceSixth = await postErasure('alice', '40.0.0.0');
    expect(aliceSixth.statusCode).toBe(429);

    // bob is a different authenticated principal reusing an IP alice just
    // used. His own bucket is untouched, so he isn't blocked by alice's.
    const bobFirst = await postErasure('bob', '40.0.0.0');
    expect(bobFirst.statusCode).toBe(202);
  });
});

// ADS-1421: same bug/fix shape as the GDPR erasure route above, for the
// self-service export route's per-principal cap.
describe('createServer — users-export route per-principal rate limit (ADS-1421)', () => {
  function makeExportAuthClient(): Parameters<typeof createServer>[0]['authClient'] {
    return {
      validateToken: (req: { accessToken: string }) =>
        Promise.resolve({
          principal: { userId: req.accessToken, roles: [1], permissions: [], rescueId: '' },
        }),
      exportUserData: (req: { userId: string }) =>
        Promise.resolve({
          user: { userId: req.userId, email: 'exported@example.com' },
          exportedAt: '2026-10-21T00:00:00.000Z',
        }),
      close: () => undefined,
    } as unknown as Parameters<typeof createServer>[0]['authClient'];
  }

  let server: FastifyInstance;

  beforeEach(async () => {
    server = await createServer({
      config: { ...baseConfig, trustProxy: true },
      logger: quietLogger,
      authClient: makeExportAuthClient(),
    });
  });

  afterEach(async () => {
    await server.close();
  });

  const getExport = (bearerToken: string, ip: string, forgedUserId?: string) =>
    server.inject({
      method: 'GET',
      url: '/api/v1/users/me/export',
      headers: {
        authorization: `Bearer ${bearerToken}`,
        'x-forwarded-for': ip,
        ...(forgedUserId ? { 'x-user-id': forgedUserId } : {}),
      },
    });

  it('enforces the per-principal cap even when the client forges a rotating x-user-id from a rotating IP', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await getExport('victim-token', `31.0.0.${i}`, `forged-user-${i}`);
      expect(res.statusCode).toBe(200);
    }
    const sixth = await getExport('victim-token', '31.0.0.99', 'forged-user-99');
    expect(sixth.statusCode).toBe(429);
  });

  it('does not share a bucket between two different authenticated users on the same IP', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await getExport('alice', `41.0.0.${i}`);
      expect(res.statusCode).toBe(200);
    }
    const aliceSixth = await getExport('alice', '41.0.0.0');
    expect(aliceSixth.statusCode).toBe(429);

    const bobFirst = await getExport('bob', '41.0.0.0');
    expect(bobFirst.statusCode).toBe(200);
  });
});

// ADS-1421: same bug/fix shape as the GDPR erasure route above, for the
// chat pet-enquiry route's per-principal cap.
describe('createServer — chat pet-enquiry route per-principal rate limit (ADS-1421)', () => {
  function makeEnquiryAuthClient(): Parameters<typeof createServer>[0]['authClient'] {
    return {
      validateToken: (req: { accessToken: string }) =>
        Promise.resolve({
          principal: { userId: req.accessToken, roles: [1], permissions: [], rescueId: '' },
        }),
      close: () => undefined,
    } as unknown as Parameters<typeof createServer>[0]['authClient'];
  }

  function makeChatClient(): Parameters<typeof createServer>[0]['chatClient'] {
    return {
      openPetEnquiry: () =>
        Promise.resolve({ chat: { chatId: 'chat-1', participantUserIds: [] }, created: true }),
      close: () => undefined,
    } as unknown as Parameters<typeof createServer>[0]['chatClient'];
  }

  let server: FastifyInstance;

  beforeEach(async () => {
    server = await createServer({
      config: { ...baseConfig, trustProxy: true },
      logger: quietLogger,
      authClient: makeEnquiryAuthClient(),
      chatClient: makeChatClient(),
    });
  });

  afterEach(async () => {
    await server.close();
  });

  const postEnquiry = (bearerToken: string, ip: string, forgedUserId?: string) =>
    server.inject({
      method: 'POST',
      url: '/api/v1/chats/enquiries',
      headers: {
        authorization: `Bearer ${bearerToken}`,
        'x-forwarded-for': ip,
        ...(forgedUserId ? { 'x-user-id': forgedUserId } : {}),
      },
      payload: { petId: 'pet-1' },
    });

  it('enforces the per-principal cap even when the client forges a rotating x-user-id from a rotating IP', async () => {
    for (let i = 0; i < 20; i++) {
      const res = await postEnquiry('victim-token', `32.0.0.${i}`, `forged-user-${i}`);
      expect(res.statusCode).toBe(201);
    }
    const twentyFirst = await postEnquiry('victim-token', '32.0.0.99', 'forged-user-99');
    expect(twentyFirst.statusCode).toBe(429);
  });

  it('does not share a bucket between two different authenticated users on the same IP', async () => {
    for (let i = 0; i < 20; i++) {
      const res = await postEnquiry('alice', `42.0.0.${i}`);
      expect(res.statusCode).toBe(201);
    }
    const aliceTwentyFirst = await postEnquiry('alice', '42.0.0.0');
    expect(aliceTwentyFirst.statusCode).toBe(429);

    // bob is a different authenticated principal reusing an IP alice just
    // used. His own bucket is untouched, so he isn't blocked by alice's.
    const bobFirst = await postEnquiry('bob', '42.0.0.0');
    expect(bobFirst.statusCode).toBe(201);
  });
});

describe('createServer — chat pet-enquiry caps follow config.enquiryRateLimit', () => {
  let server: FastifyInstance;

  beforeEach(async () => {
    server = await createServer({
      config: {
        ...baseConfig,
        trustProxy: true,
        enquiryRateLimit: { ipMax: 3, userMax: 2 },
      },
      logger: quietLogger,
      authClient: {
        validateToken: (req: { accessToken: string }) =>
          Promise.resolve({
            principal: { userId: req.accessToken, roles: [1], permissions: [], rescueId: '' },
          }),
        close: () => undefined,
      } as unknown as Parameters<typeof createServer>[0]['authClient'],
      chatClient: {
        openPetEnquiry: () =>
          Promise.resolve({ chat: { chatId: 'chat-1', participantUserIds: [] }, created: true }),
        close: () => undefined,
      } as unknown as Parameters<typeof createServer>[0]['chatClient'],
    });
  });

  afterEach(async () => {
    await server.close();
  });

  const postEnquiry = (bearerToken: string, ip: string) =>
    server.inject({
      method: 'POST',
      url: '/api/v1/chats/enquiries',
      headers: { authorization: `Bearer ${bearerToken}`, 'x-forwarded-for': ip },
      payload: { petId: 'pet-1' },
    });

  it('applies the configured per-user cap across different IPs', async () => {
    expect((await postEnquiry('cap-user', '61.0.0.1')).statusCode).toBe(201);
    expect((await postEnquiry('cap-user', '61.0.0.2')).statusCode).toBe(201);
    expect((await postEnquiry('cap-user', '61.0.0.3')).statusCode).toBe(429);
  });

  it('applies the configured per-IP cap across different users', async () => {
    for (const user of ['ip-a', 'ip-b', 'ip-c']) {
      expect((await postEnquiry(user, '62.0.0.1')).statusCode).toBe(201);
    }
    expect((await postEnquiry('ip-d', '62.0.0.1')).statusCode).toBe(429);
  });
});

// ADS-1421: same bug/fix shape as the GDPR erasure route above, for the
// moderation report-filing route's per-principal cap.
describe('createServer — moderation report-filing route per-principal rate limit (ADS-1421)', () => {
  function makeReportAuthClient(): Parameters<typeof createServer>[0]['authClient'] {
    return {
      validateToken: (req: { accessToken: string }) =>
        Promise.resolve({
          principal: { userId: req.accessToken, roles: [1], permissions: [], rescueId: '' },
        }),
      close: () => undefined,
    } as unknown as Parameters<typeof createServer>[0]['authClient'];
  }

  function makeModerationClient(): Parameters<typeof createServer>[0]['moderationClient'] {
    return {
      fileReport: () => Promise.resolve({ report: { reportId: 'rep-1' } }),
      close: () => undefined,
    } as unknown as Parameters<typeof createServer>[0]['moderationClient'];
  }

  let server: FastifyInstance;

  beforeEach(async () => {
    server = await createServer({
      config: { ...baseConfig, trustProxy: true },
      logger: quietLogger,
      authClient: makeReportAuthClient(),
      moderationClient: makeModerationClient(),
    });
  });

  afterEach(async () => {
    await server.close();
  });

  const postReport = (bearerToken: string, ip: string, forgedUserId?: string) =>
    server.inject({
      method: 'POST',
      url: '/api/v1/moderation/reports',
      headers: {
        authorization: `Bearer ${bearerToken}`,
        'x-forwarded-for': ip,
        ...(forgedUserId ? { 'x-user-id': forgedUserId } : {}),
      },
      payload: { reportedEntityId: 'ent-1', title: 't', description: 'd' },
    });

  it('enforces the per-principal cap even when the client forges a rotating x-user-id from a rotating IP', async () => {
    for (let i = 0; i < 30; i++) {
      const res = await postReport('victim-token', `33.0.0.${i}`, `forged-user-${i}`);
      expect(res.statusCode).toBe(201);
    }
    const thirtyFirst = await postReport('victim-token', '33.0.0.199', 'forged-user-199');
    expect(thirtyFirst.statusCode).toBe(429);
  });

  it('does not share a bucket between two different authenticated users on the same IP', async () => {
    for (let i = 0; i < 30; i++) {
      const res = await postReport('alice', `43.0.0.${i}`);
      expect(res.statusCode).toBe(201);
    }
    const aliceNext = await postReport('alice', '43.0.0.0');
    expect(aliceNext.statusCode).toBe(429);

    // bob is a different authenticated principal reusing an IP alice just
    // used. His own bucket is untouched, so he isn't blocked by alice's.
    const bobFirst = await postReport('bob', '43.0.0.0');
    expect(bobFirst.statusCode).toBe(201);
  });
});

// Domain routes register whenever their gRPC client is wired — there is
// no migration toggle anymore. A path whose client isn't wired, or that
// the gateway doesn't own, falls through to the 404 handler.
describe('createServer — domain route registration', () => {
  let server: FastifyInstance;

  // A stub applications client whose List resolves an empty page. Only
  // the List path is exercised here.
  const applicationsClient = {
    list: () => Promise.resolve({ applications: [] }),
  } as unknown as Parameters<typeof createServer>[0]['applicationsClient'];

  afterEach(async () => {
    await server?.close();
  });

  it('registers /api/v1/applications when the applications client is wired', async () => {
    server = await createServer({
      config: baseConfig,
      logger: quietLogger,
      applicationsClient,
    });
    const res = await server.inject({ method: 'GET', url: '/api/v1/applications' });
    // The gateway route served it — the view adapter wraps the (empty)
    // result in the canonical { success, data, pagination } envelope.
    expect(res.json()).toEqual({
      success: true,
      data: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 1, hasNext: false, hasPrev: false },
    });
  });

  it('404s /api/v1/applications when no applications client is wired', async () => {
    server = await createServer({
      config: baseConfig,
      logger: quietLogger,
    });
    const res = await server.inject({ method: 'GET', url: '/api/v1/applications' });
    expect(res.statusCode).toBe(404);
  });

  it('404s an /api/* path the gateway does not own', async () => {
    server = await createServer({
      config: baseConfig,
      logger: quietLogger,
      applicationsClient,
    });
    const res = await server.inject({ method: 'GET', url: '/api/v1/nonexistent' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found' });
  });
});

describe('createServer — billing webhook registration (#2354)', () => {
  let server: FastifyInstance;
  const SECRET = 'whsec_test_0123456789abcdef';
  const applyBillingEvent = vi.fn().mockResolvedValue({ outcome: 'applied' });
  const rescueClient = { applyBillingEvent } as unknown as Parameters<
    typeof createServer
  >[0]['rescueClient'];
  const billingOn = {
    ...baseConfig,
    billing: { enabled: true, webhookSecret: SECRET, devWebhookEnabled: false },
  };

  afterEach(async () => {
    await server?.close();
    applyBillingEvent.mockClear();
  });

  it('404s the webhook when billing is off, even with the rescue client wired', async () => {
    server = await createServer({ config: baseConfig, logger: quietLogger, rescueClient });
    const res = await server.inject({
      method: 'POST',
      url: '/api/v1/webhooks/stripe',
      headers: { 'content-type': 'application/json' },
      payload: '{}',
    });
    expect(res.statusCode).toBe(404);
  });

  it('serves the webhook when billing is on: unsigned is 400, signed is accepted', async () => {
    server = await createServer({ config: billingOn, logger: quietLogger, rescueClient });
    const body = JSON.stringify({
      id: 'evt_1',
      type: 'charge.succeeded',
      created: 1,
      data: { object: {} },
    });
    const unsigned = await server.inject({
      method: 'POST',
      url: '/api/v1/webhooks/stripe',
      headers: { 'content-type': 'application/json' },
      payload: body,
    });
    expect(unsigned.statusCode).toBe(400);

    const t = Math.floor(Date.now() / 1000);
    const signed = await server.inject({
      method: 'POST',
      url: '/api/v1/webhooks/stripe',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': signStripePayload(body, SECRET, t),
      },
      payload: body,
    });
    expect(signed.statusCode).toBe(200);
  });

  it('404s the stub checkout when billing is off', async () => {
    server = await createServer({ config: baseConfig, logger: quietLogger, rescueClient });
    const res = await server.inject({
      method: 'POST',
      url: '/api/v1/rescues/rsc-1/billing/checkout-session',
      payload: {},
    });
    expect(res.statusCode).toBe(404);
  });

  it('serves the stub checkout route when billing is on (an empty body is a 400, not a 404)', async () => {
    server = await createServer({ config: billingOn, logger: quietLogger, rescueClient });
    const res = await server.inject({
      method: 'POST',
      url: '/api/v1/rescues/rsc-1/billing/checkout-session',
      payload: {},
    });
    expect(res.statusCode).toBe(400);
  });

  it('404s the billing status when billing is off, and serves it when on', async () => {
    server = await createServer({ config: baseConfig, logger: quietLogger, rescueClient });
    const off = await server.inject({ method: 'GET', url: '/api/v1/rescues/rsc-1/billing' });
    expect(off.statusCode).toBe(404);
    await server.close();

    server = await createServer({ config: billingOn, logger: quietLogger, rescueClient });
    const on = await server.inject({ method: 'GET', url: '/api/v1/rescues/rsc-1/billing' });
    // Registered: reaches the (unmocked) service client rather than the 404 handler.
    expect(on.statusCode).not.toBe(404);
  });

  it('keeps the dev fake-webhook route off unless the dev flag is set', async () => {
    server = await createServer({ config: billingOn, logger: quietLogger, rescueClient });
    const res = await server.inject({
      method: 'POST',
      url: '/api/v1/dev/billing/fake-webhook',
      payload: {},
    });
    expect(res.statusCode).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// /docs gate — admin only when authClient is wired
// ---------------------------------------------------------------------------
//
// The authenticate hook strips x-user-* headers, validates the Bearer
// token, and stamps the principal back onto the request. A second
// onRequest hook (registered after authenticate) gates /docs by checking
// x-user-roles. /openapi.json stays open for SDK generation tooling.
describe('createServer — /docs gate (admin only)', () => {
  let server: FastifyInstance;

  // Minimal authClient stubs — only validateToken is called by the
  // authenticate middleware in this suite.

  function makeAuthClient(roles: number[]) {
    return {
      validateToken: () =>
        Promise.resolve({
          principal: {
            userId: 'u-test',
            roles,
            permissions: [],
            rescueId: '',
          },
        }),
      close: () => undefined,
    } as unknown as Parameters<typeof createServer>[0]['authClient'];
  }

  afterEach(async () => {
    await server?.close();
  });

  it('returns 401 for unauthenticated requests to /docs when authClient is wired', async () => {
    // ADS-1255: /docs is not public, so the authenticate backstop now rejects a
    // tokenless request with 401 (unauthenticated) before the admin-only /docs
    // gate — which is more correct than the gate's 403 (forbidden) for a caller
    // with no credentials. The gate still 403s an authenticated non-admin (next
    // test).
    server = await createServer({
      config: baseConfig,
      logger: quietLogger,
      authClient: makeAuthClient([]), // stub — won't be called (no Bearer token)
    });
    const res = await server.inject({ method: 'GET', url: '/docs' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'authentication required' });
  });

  it('returns 403 for non-admin authenticated requests to /docs', async () => {
    // Role 1 = adopter — not admin
    server = await createServer({
      config: baseConfig,
      logger: quietLogger,
      authClient: makeAuthClient([1]),
    });
    const res = await server.inject({
      method: 'GET',
      url: '/docs',
      headers: { authorization: 'Bearer some-valid-token' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('allows admin users through to /docs', async () => {
    // Role 3 = admin
    server = await createServer({
      config: baseConfig,
      logger: quietLogger,
      authClient: makeAuthClient([3]),
    });
    const res = await server.inject({
      method: 'GET',
      url: '/docs',
      headers: { authorization: 'Bearer some-valid-token' },
    });
    // swaggerUi returns 200 (HTML) or 302 redirect — either way, not 403
    expect(res.statusCode).not.toBe(403);
  });

  it('allows super_admin users through to /docs', async () => {
    // Role 5 = super_admin
    server = await createServer({
      config: baseConfig,
      logger: quietLogger,
      authClient: makeAuthClient([5]),
    });
    const res = await server.inject({
      method: 'GET',
      url: '/docs',
      headers: { authorization: 'Bearer some-valid-token' },
    });
    expect(res.statusCode).not.toBe(403);
  });

  it('serves /openapi.json without authentication (stays open for SDK tooling)', async () => {
    server = await createServer({
      config: baseConfig,
      logger: quietLogger,
      authClient: makeAuthClient([]),
    });
    const res = await server.inject({ method: 'GET', url: '/openapi.json' });
    expect(res.statusCode).toBe(200);
  });

  it('leaves /docs open when no authClient is wired (dev / smoke-test mode)', async () => {
    server = await createServer({
      config: baseConfig,
      logger: quietLogger,
      // No authClient — authenticate middleware is skipped entirely
    });
    const res = await server.inject({ method: 'GET', url: '/docs' });
    expect(res.statusCode).not.toBe(403);
  });
});

// ---------------------------------------------------------------------------
// ADS-1255 backstop × CORS preflight — the tokenless backstop must NOT break
// browser preflight. @fastify/cors is registered before authenticate, so it
// short-circuits an OPTIONS preflight before the backstop's onRequest hook
// runs. If that ordering ever regressed, every cross-origin authenticated
// request would fail preflight — hence this guard.
// ---------------------------------------------------------------------------
describe('createServer — auth backstop does not 401 CORS preflight', () => {
  let server: FastifyInstance;

  const authClientStub = {
    validateToken: () => Promise.resolve({ principal: undefined }),
    close: () => undefined,
  } as unknown as Parameters<typeof createServer>[0]['authClient'];

  afterEach(async () => {
    await server?.close();
  });

  it('lets an OPTIONS preflight to a protected path through (CORS answers before the backstop)', async () => {
    server = await createServer({
      config: baseConfig,
      logger: quietLogger,
      authClient: authClientStub,
    });
    const res = await server.inject({
      method: 'OPTIONS',
      url: '/api/v1/applications',
      headers: {
        origin: 'http://localhost:3000',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization,content-type',
      },
    });
    // CORS handles preflight — never the 401 the backstop would give a
    // tokenless protected request.
    expect(res.statusCode).not.toBe(401);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
  });

  it('allows the x-client-location header in a cross-origin preflight', async () => {
    server = await createServer({
      config: baseConfig,
      logger: quietLogger,
      authClient: authClientStub,
    });
    const res = await server.inject({
      method: 'OPTIONS',
      url: '/api/v1/pets/pet-1',
      headers: {
        origin: 'http://localhost:3000',
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'x-client-location',
      },
    });
    expect(res.statusCode).toBeLessThan(300);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(String(res.headers['access-control-allow-headers']).toLowerCase()).toContain(
      'x-client-location'
    );
  });

  it('still 401s a real tokenless request to a protected path (backstop is active)', async () => {
    server = await createServer({
      config: baseConfig,
      logger: quietLogger,
      authClient: authClientStub,
    });
    const res = await server.inject({ method: 'GET', url: '/api/v1/applications' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'authentication required' });
  });
});

// ---------------------------------------------------------------------------
// Security headers — Helmet (defence-in-depth alongside nginx)
// ---------------------------------------------------------------------------
describe('createServer — security headers (Helmet)', () => {
  let server: FastifyInstance;

  beforeEach(async () => {
    server = await createServer({ config: baseConfig, logger: quietLogger });
  });

  afterEach(async () => {
    await server.close();
  });

  it('sets x-content-type-options: nosniff on responses', async () => {
    const res = await server.inject({ method: 'GET', url: '/health/simple' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  // ADS-1260: emit DENY (not Helmet's default SAMEORIGIN) so it agrees with the
  // `X-Frame-Options: DENY` nginx appends at the edge — no conflicting values.
  it('sets x-frame-options: DENY on responses', async () => {
    const res = await server.inject({ method: 'GET', url: '/health/simple' });
    expect(res.headers['x-frame-options']).toBe('DENY');
  });

  // ADS-974: Helmet's HSTS default (180 days) conflicts with prod nginx's
  // 2-year preload-eligible value — since nginx's `add_header ... always`
  // merges with rather than replaces an upstream HSTS header, a gateway-
  // direct response must already carry the same value nginx sends, so the
  // two never disagree.
  it('sets a single HSTS header matching nginx (2y, includeSubDomains, preload)', async () => {
    const res = await server.inject({ method: 'GET', url: '/health/simple' });
    expect(res.headers['strict-transport-security']).toBe(
      'max-age=63072000; includeSubDomains; preload'
    );
  });
});

// ADS-1378: the gateway used to disable CSP entirely and rely on nginx, so any
// path that bypasses nginx (the default `pnpm docker:dev` profile, an internal
// LB, a debug run) had no CSP at all. The policy mirrors the API-host policy in
// deploy/gateway/nginx.conf, so a browser behind nginx sees two agreeing values.
describe('createServer — Content-Security-Policy (ADS-1378)', () => {
  let server: FastifyInstance;

  beforeEach(async () => {
    server = await createServer({ config: baseConfig, logger: quietLogger });
  });

  afterEach(async () => {
    await server.close();
  });

  const directivesOf = (header: unknown): Map<string, string[]> => {
    expect(typeof header).toBe('string');
    return new Map(
      String(header)
        .split(';')
        .map(part => part.trim().split(/\s+/))
        .filter(([name]) => name)
        .map(([name, ...values]) => [name, values])
    );
  };

  it('sends a strict CSP on JSON API responses', async () => {
    const res = await server.inject({ method: 'GET', url: '/health/simple' });
    const csp = directivesOf(res.headers['content-security-policy']);

    expect(csp.get('default-src')).toEqual(["'self'"]);
    expect(csp.get('script-src')).toEqual(["'self'"]);
    expect(csp.get('style-src')).toEqual(["'self'"]);
    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.get('base-uri')).toEqual(["'self'"]);
    expect(csp.get('form-action')).toEqual(["'self'"]);
  });

  it('names the CSP violation report endpoint, which accepts a report end to end', async () => {
    const res = await server.inject({ method: 'GET', url: '/health/simple' });
    const csp = directivesOf(res.headers['content-security-policy']);

    expect(csp.get('report-uri')).toEqual(['/api/v1/monitoring/csp-report']);

    const report = await server.inject({
      method: 'POST',
      url: '/api/v1/monitoring/csp-report',
      headers: { 'content-type': 'application/csp-report' },
      payload: JSON.stringify({ 'csp-report': { 'effective-directive': 'script-src-elem' } }),
    });
    expect(report.statusCode).toBe(204);
  });

  it('never allows unsafe-eval or unsafe-inline anywhere in the policy', async () => {
    const res = await server.inject({ method: 'GET', url: '/health/simple' });

    expect(res.headers['content-security-policy']).not.toMatch(/unsafe-(eval|inline)/);
  });

  it('does not force https upgrades, which would break the plain-http dev profile', async () => {
    const res = await server.inject({ method: 'GET', url: '/health/simple' });

    expect(res.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
  });

  it('serves Swagger UI at /docs under the same policy, with nothing inline to relax', async () => {
    const page = await server.inject({ method: 'GET', url: '/docs' });

    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.headers['content-security-policy']).not.toMatch(/unsafe-(eval|inline)/);

    // script-src 'self' / style-src 'self' only render the page if every script
    // is an external same-origin file and there is no inline <style> or style="".
    const html = page.body;
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts.length).toBeGreaterThan(0);
    for (const [, attrs, body] of scripts) {
      expect(attrs).toMatch(/\bsrc="[^"]+"/);
      expect(body?.trim()).toBe('');
    }
    expect(html).not.toMatch(/<style\b/i);
    expect(html).not.toMatch(/\sstyle=/i);

    // Every script and stylesheet the page loads is a same-origin gateway
    // asset, and is served under the policy too.
    const origin = 'http://gateway.test';
    const assetUrls = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map(
      match => new URL(match[1] ?? '', `${origin}/docs`)
    );
    expect(assetUrls.length).toBeGreaterThan(0);
    for (const assetUrl of assetUrls) {
      expect(assetUrl.origin).toBe(origin);
      const asset = await server.inject({ method: 'GET', url: assetUrl.pathname });
      expect(asset.statusCode).toBe(200);
      expect(asset.headers['content-security-policy']).toBe(
        page.headers['content-security-policy']
      );
    }
  });
});

// ---------------------------------------------------------------------------
// CORS headers
// ---------------------------------------------------------------------------
describe('createServer — CORS', () => {
  let server: FastifyInstance;

  afterEach(async () => {
    await server?.close();
  });

  it('includes access-control-allow-origin for a request from an allowed origin', async () => {
    server = await createServer({
      config: { ...baseConfig, cors: { origins: ['http://localhost:3000'] } },
      logger: quietLogger,
    });
    const res = await server.inject({
      method: 'GET',
      url: '/health/simple',
      headers: { origin: 'http://localhost:3000' },
    });
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
  });

  it('does not include access-control-allow-origin for an unknown origin', async () => {
    server = await createServer({
      config: { ...baseConfig, cors: { origins: ['http://localhost:3000'] } },
      logger: quietLogger,
    });
    const res = await server.inject({
      method: 'GET',
      url: '/health/simple',
      headers: { origin: 'http://evil.example.com' },
    });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('createServer — Sentry tunnel', () => {
  const envelopeFor = (dsn: string): string => `${JSON.stringify({ dsn })}\n{"type":"event"}\n{}`;

  it('does not register the tunnel route when SENTRY_TUNNEL_DSN is unset', async () => {
    const server = await createServer({ config: baseConfig, logger: quietLogger });
    try {
      const res = await server.inject({
        method: 'POST',
        url: '/api/v1/monitoring/errors',
        headers: { 'content-type': 'text/plain' },
        payload: envelopeFor('https://k@x.example/1'),
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await server.close();
    }
  });

  it('serves the tunnel without a token or CSRF header when SENTRY_TUNNEL_DSN is set', async () => {
    const server = await createServer({
      config: { ...baseConfig, sentryTunnelDsn: 'http://k@glitchtip-web:8080/1' },
      logger: quietLogger,
    });
    try {
      // An envelope for another project is refused by the route itself (400),
      // which shows the request got past authentication and CSRF.
      const res = await server.inject({
        method: 'POST',
        url: '/api/v1/monitoring/errors',
        headers: { 'content-type': 'text/plain', cookie: 'csrfToken=abc; accessToken=a.b.c' },
        payload: envelopeFor('https://k@x.example/2'),
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await server.close();
    }
  });

  it('refuses to start when SENTRY_TUNNEL_DSN is not a DSN', async () => {
    await expect(
      createServer({
        config: { ...baseConfig, sentryTunnelDsn: 'glitchtip-web:8080' },
        logger: quietLogger,
      })
    ).rejects.toThrow('SENTRY_TUNNEL_DSN is not a valid Sentry DSN');
  });
});

// The per-token cap on the public referee routes is an optional route option, so pin that
// createServer actually wires it: the 11th request for one token inside the window is refused
// even though the per-IP cap (30/min) has not been reached.
describe('createServer — reference response per-token rate limit', () => {
  it('throttles repeated requests for one token', async () => {
    const getReferenceRequest = vi
      .fn()
      .mockResolvedValue({ expiresAt: '2026-07-15T10:00:00.000Z' });
    const server = await createServer({
      config: baseConfig,
      logger: quietLogger,
      applicationsClient: { getReferenceRequest } as unknown as NonNullable<
        Parameters<typeof createServer>[0]['applicationsClient']
      >,
    });
    try {
      const url = `/api/v1/reference-responses/${'a'.repeat(43)}`;
      const statuses: number[] = [];
      for (let i = 0; i < 11; i += 1) {
        statuses.push((await server.inject({ method: 'GET', url })).statusCode);
      }
      expect(statuses.slice(0, 10).every(s => s === 200)).toBe(true);
      expect(statuses[10]).toBe(429);
    } finally {
      await server.close();
    }
  });
});
