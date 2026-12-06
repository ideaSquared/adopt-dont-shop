import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthV1, type ValidateTokenResponse } from '@adopt-dont-shop/proto';
import { verifyPrincipalToken } from '@adopt-dont-shop/service-bootstrap';

import type { AuthClient } from '../grpc-clients/auth-client.js';
import type { RescueClient } from '../grpc-clients/rescue-client.js';

import {
  __TEST_INFRA_PUBLIC_PREFIXES,
  invalidateRescueIdCache,
  registerAuthenticate,
} from './authenticate.js';
import { stubClient } from '../../test/helpers/stub-client.js';
import { makeTestLogger as makeSpyLogger, quietLogger } from '../../test/helpers/test-logger.js';

type ValidatedHeaders = {
  'x-user-id'?: string;
  'x-user-roles'?: string;
  'x-user-permissions'?: string;
  'x-rescue-id'?: string;
};

// Echo the identity headers the middleware left on the request. Anything
// spoofable that survives is a failure.
const echoHandler = async (req: { headers: Record<string, unknown> }) => {
  const h = req.headers as Record<string, string | undefined>;
  return {
    userId: h['x-user-id'] ?? null,
    roles: h['x-user-roles'] ?? null,
    permissions: h['x-user-permissions'] ?? null,
    rescueId: h['x-rescue-id'] ?? null,
    principalToken: h['x-principal-token'] ?? null,
  };
};

async function makeApp(
  authClient: AuthClient,
  principalSigningKey?: string,
  rescueClient?: RescueClient,
  logger: Parameters<typeof registerAuthenticate>[1]['logger'] = quietLogger,
  metricsBearerToken?: string
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  // Cookie parsing (ADS-919) — the middleware falls back to the
  // `accessToken` cookie when no Authorization header is present.
  await app.register(cookie);
  // Protected echo — no `config.public`, so the ADS-1255 backstop 401s it
  // when no token is present.
  app.get('/api/echo', echoHandler);
  // Public echo — opts in via `config.public`, mirroring a real public route,
  // so a tokenless request reaches the handler (and we can still assert the
  // header-strip ran).
  app.get('/api/public-echo', { config: { public: true } }, echoHandler);
  app.get('/health/simple', async () => ({ ok: true }));
  app.get('/health', async () => ({ ok: true }));
  // Infra endpoints reachable via the INFRA_PUBLIC_PREFIXES exception (they're
  // registered by shared packages in production, so they carry no config.public
  // and must pass on prefix alone).
  app.get('/metrics', async () => 'ok');
  app.get('/openapi.json', async () => ({ openapi: '3.0.0' }));
  // Auth mint/verify routes are public in production (config.public); mirror
  // that here so the validate-but-don't-block behaviour is exercised.
  app.post('/api/v1/auth/login', { config: { public: true } }, async () => ({ logged: 'in' }));
  app.post('/api/v1/auth/refresh-token', { config: { public: true } }, async () => ({
    refreshed: true,
  }));
  await registerAuthenticate(app, {
    authClient,
    logger,
    principalSigningKey,
    rescueClient,
    metricsBearerToken,
  });
  return app;
}

// Minimal RescueClient stub — the enrichment only ever calls
// getMyStaffMembership, so the rest of the surface is left unimplemented.
function makeRescueClient(impl: () => Promise<unknown>): {
  client: RescueClient;
  mock: ReturnType<typeof vi.fn>;
} {
  const mock = vi.fn(impl);
  const client = { getMyStaffMembership: mock } as unknown as RescueClient;
  return { client, mock };
}

function makeAuthClient(): { client: AuthClient; validateMock: ReturnType<typeof vi.fn> } {
  const validateMock = vi.fn();
  const client = stubClient<AuthClient>({
    validateToken: validateMock,
    close: vi.fn(),
  });
  return { client, validateMock };
}

const VALIDATED_RES: ValidateTokenResponse = {
  principal: {
    userId: 'usr-1',
    roles: [AuthV1.UserRole.USER_ROLE_RESCUE_STAFF, AuthV1.UserRole.USER_ROLE_ADMIN],
    permissions: ['pets.read', 'pets.update'],
    rescueId: 'rsc-1',
  },
  expiresAt: '2026-06-05T18:30:00Z',
};

describe('registerAuthenticate — header spoofing', () => {
  let app: FastifyInstance;
  let validateMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    const m = makeAuthClient();
    validateMock = m.validateMock;
    app = await makeApp(m.client);
  });

  afterEach(async () => {
    await app.close();
  });

  it('strips client-supplied x-user-* headers when no Authorization is present', async () => {
    // Public route so the tokenless request reaches the echo handler (a
    // protected route would be 401'd by the ADS-1255 backstop before the
    // handler runs); the strip must still have happened.
    const res = await app.inject({
      method: 'GET',
      url: '/api/public-echo',
      headers: {
        'x-user-id': 'attacker',
        'x-user-roles': 'super_admin',
        'x-user-permissions': 'admin.security.manage',
        'x-rescue-id': 'rsc-attacker',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as ValidatedHeaders;
    expect(body['x-user-id']).toBeUndefined();
    expect(body['x-user-roles']).toBeUndefined();
    expect(body['x-user-permissions']).toBeUndefined();
    expect(body['x-rescue-id']).toBeUndefined();
    // Never even called ValidateToken — no Authorization header.
    expect(validateMock).not.toHaveBeenCalled();
  });

  it('replaces client-supplied x-user-* with the validated principal when Authorization is present', async () => {
    validateMock.mockResolvedValueOnce(VALIDATED_RES);

    const res = await app.inject({
      method: 'GET',
      url: '/api/echo',
      headers: {
        authorization: 'Bearer good.token',
        'x-user-id': 'attacker',
        'x-user-roles': 'super_admin',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      userId: string;
      roles: string;
      permissions: string;
      rescueId: string;
    };
    expect(body.userId).toBe('usr-1');
    expect(body.roles).toBe('rescue_staff,admin');
    expect(body.permissions).toBe('pets.read,pets.update');
    expect(body.rescueId).toBe('rsc-1');
  });
});

describe('registerAuthenticate — accessToken cookie fallback (ADS-919)', () => {
  let app: FastifyInstance;
  let validateMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    const m = makeAuthClient();
    validateMock = m.validateMock;
    app = await makeApp(m.client);
  });

  afterEach(async () => {
    await app.close();
  });

  it('authenticates via the httpOnly accessToken cookie when no Authorization header is present', async () => {
    validateMock.mockResolvedValueOnce(VALIDATED_RES);

    const res = await app.inject({
      method: 'GET',
      url: '/api/echo',
      headers: { cookie: 'accessToken=cookie.jwt' },
    });

    expect(res.statusCode).toBe(200);
    expect(validateMock).toHaveBeenCalledWith({ accessToken: 'cookie.jwt' }, expect.anything());
    const body = res.json() as { userId: string | null };
    expect(body.userId).toBe('usr-1');
  });

  it('prefers the Authorization header over the accessToken cookie when both are present', async () => {
    validateMock.mockResolvedValueOnce(VALIDATED_RES);

    await app.inject({
      method: 'GET',
      url: '/api/echo',
      headers: {
        authorization: 'Bearer header.jwt',
        cookie: 'accessToken=cookie.jwt',
      },
    });

    expect(validateMock).toHaveBeenCalledWith({ accessToken: 'header.jwt' }, expect.anything());
  });

  it('401s a protected path with an invalid accessToken cookie', async () => {
    validateMock.mockRejectedValueOnce(Object.assign(new Error('bad token'), { code: 16 }));

    const res = await app.inject({
      method: 'GET',
      url: '/api/echo',
      headers: { cookie: 'accessToken=expired.jwt' },
    });

    expect(res.statusCode).toBe(401);
  });

  it('passes through with no principal when neither an Authorization header nor a cookie is present (public route)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/public-echo' });

    expect(res.statusCode).toBe(200);
    expect(validateMock).not.toHaveBeenCalled();
    const body = res.json() as { userId: string | null };
    expect(body.userId).toBeNull();
  });
});

describe('registerAuthenticate — rescueId enrichment (ADS-863)', () => {
  // Distinct userIds per test so the module-level memoisation cache doesn't
  // bleed one test's resolved rescueId into the next.
  const staffNoRescue = (userId: string): ValidateTokenResponse => ({
    principal: {
      userId,
      roles: [AuthV1.UserRole.USER_ROLE_RESCUE_STAFF],
      permissions: ['pets.create'],
      rescueId: '',
    },
    expiresAt: '2026-06-05T18:30:00Z',
  });

  it('resolves and stamps x-rescue-id for a rescue-staff principal that lacks one', async () => {
    const { client, validateMock } = makeAuthClient();
    validateMock.mockResolvedValueOnce(staffNoRescue('usr-rescue-a'));
    const { client: rescueClient, mock } = makeRescueClient(async () => ({
      staffMember: { rescueId: 'rsc-resolved' },
    }));
    const app = await makeApp(client, undefined, rescueClient);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/echo',
        headers: { authorization: 'Bearer good.token' },
      });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { rescueId: string | null }).rescueId).toBe('rsc-resolved');
      expect(mock).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it('stops stamping x-rescue-id on the next request once the cached membership is invalidated (ENG-1508)', async () => {
    const { client, validateMock } = makeAuthClient();
    validateMock.mockResolvedValue(staffNoRescue('usr-rescue-removed'));
    let removed = false;
    const { client: rescueClient } = makeRescueClient(async () => {
      if (removed) {
        // grpc-js status.NOT_FOUND = 5
        throw Object.assign(new Error('no membership'), { code: 5 });
      }
      return { staffMember: { rescueId: 'rsc-resolved' } };
    });
    const app = await makeApp(client, undefined, rescueClient);
    const rescueIdOf = async (): Promise<string | null> => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/echo',
        headers: { authorization: 'Bearer good.token' },
      });
      return (res.json() as { rescueId: string | null }).rescueId;
    };
    try {
      expect(await rescueIdOf()).toBe('rsc-resolved');
      removed = true;
      expect(await rescueIdOf()).toBe('rsc-resolved');

      invalidateRescueIdCache('usr-rescue-removed');

      expect(await rescueIdOf()).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('does not cache a lookup that was already in flight when the membership was invalidated (ENG-1508)', async () => {
    const { client, validateMock } = makeAuthClient();
    validateMock.mockResolvedValue(staffNoRescue('usr-rescue-inflight'));
    let releaseStale: (() => void) | undefined;
    let call = 0;
    const { client: rescueClient } = makeRescueClient(async () => {
      call += 1;
      if (call === 1) {
        // Stale read: started before the removal, completes after invalidation.
        await new Promise<void>(resolve => {
          releaseStale = resolve;
        });
        return { staffMember: { rescueId: 'rsc-stale' } };
      }
      // grpc-js status.NOT_FOUND = 5
      throw Object.assign(new Error('no membership'), { code: 5 });
    });
    const app = await makeApp(client, undefined, rescueClient);
    const get = () =>
      app.inject({
        method: 'GET',
        url: '/api/echo',
        headers: { authorization: 'Bearer good.token' },
      });
    const rescueIdOf = (res: Awaited<ReturnType<typeof get>>): string | null =>
      (res.json() as { rescueId: string | null }).rescueId;
    try {
      const inflight = get();
      await vi.waitFor(() => expect(releaseStale).toBeDefined());

      invalidateRescueIdCache('usr-rescue-inflight');
      releaseStale?.();
      await inflight;

      expect(rescueIdOf(await get())).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('proceeds without x-rescue-id when the lookup finds no membership (fail-open)', async () => {
    const { client, validateMock } = makeAuthClient();
    validateMock.mockResolvedValueOnce(staffNoRescue('usr-rescue-b'));
    // grpc-js status.NOT_FOUND = 5
    const { client: rescueClient } = makeRescueClient(async () => {
      throw Object.assign(new Error('no membership'), { code: 5 });
    });
    const app = await makeApp(client, undefined, rescueClient);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/echo',
        headers: { authorization: 'Bearer good.token' },
      });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { rescueId: string | null }).rescueId).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('stamps the role and resolves x-rescue-id for a rescue volunteer, so rescue-scoped checks work for them', async () => {
    const { client, validateMock } = makeAuthClient();
    validateMock.mockResolvedValueOnce({
      principal: {
        userId: 'usr-volunteer',
        roles: [AuthV1.UserRole.USER_ROLE_RESCUE_VOLUNTEER],
        permissions: ['pets.read'],
        rescueId: '',
      },
      expiresAt: '2026-06-05T18:30:00Z',
    });
    const { client: rescueClient, mock } = makeRescueClient(async () => ({
      staffMember: { rescueId: 'rsc-volunteer' },
    }));
    const app = await makeApp(client, undefined, rescueClient);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/echo',
        headers: { authorization: 'Bearer good.token' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { roles: string | null; rescueId: string | null };
      expect(body.roles).toBe('rescue_volunteer');
      expect(body.rescueId).toBe('rsc-volunteer');
      expect(mock).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it('does not call the rescue service for a non-rescue principal', async () => {
    const { client, validateMock } = makeAuthClient();
    validateMock.mockResolvedValueOnce({
      principal: {
        userId: 'usr-adopter',
        roles: [AuthV1.UserRole.USER_ROLE_ADOPTER],
        permissions: ['pets.read'],
        rescueId: '',
      },
      expiresAt: '2026-06-05T18:30:00Z',
    });
    const { client: rescueClient, mock } = makeRescueClient(async () => ({
      staffMember: { rescueId: 'should-not-be-used' },
    }));
    const app = await makeApp(client, undefined, rescueClient);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/echo',
        headers: { authorization: 'Bearer good.token' },
      });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { rescueId: string | null }).rescueId).toBeNull();
      expect(mock).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});

describe('registerAuthenticate — public paths', () => {
  let app: FastifyInstance;
  let validateMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    const m = makeAuthClient();
    validateMock = m.validateMock;
    app = await makeApp(m.client);
  });

  afterEach(async () => {
    await app.close();
  });

  it('does not call ValidateToken for /health/simple', async () => {
    const res = await app.inject({ method: 'GET', url: '/health/simple' });
    expect(res.statusCode).toBe(200);
    expect(validateMock).not.toHaveBeenCalled();
  });

  it('passes through /api/v1/auth/login even when ValidateToken would reject the token', async () => {
    validateMock.mockRejectedValueOnce(Object.assign(new Error('expired'), { code: 16 }));

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { authorization: 'Bearer expired.token' },
      payload: {},
    });
    expect(res.statusCode).toBe(200);
  });

  // Regression: the public allowlist must match the REAL registered route
  // prefix (`/api/v1/auth/*`). A stale access token attached to a
  // refresh-token call must not 401 before the handler runs, or
  // token-based clients can never recover an expired session.
  it('passes through /api/v1/auth/refresh-token when an expired token is attached', async () => {
    validateMock.mockRejectedValueOnce(Object.assign(new Error('expired'), { code: 16 }));

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh-token',
      headers: { authorization: 'Bearer expired.token' },
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ refreshed: true });
  });

  it('exposes only the shared-infra prefixes as the non-config public exception', () => {
    // The /api/v1/* surface is public-gated per-route via config.public; only
    // the shared-package infra endpoints are matched by prefix, and each must
    // be collision-free (no protected route lives under these).
    expect([...__TEST_INFRA_PUBLIC_PREFIXES]).toEqual(['/health', '/metrics', '/openapi.json']);
  });

  it('lets tokenless requests through to the infra endpoints via the prefix exception', async () => {
    for (const url of ['/health', '/health/simple', '/metrics', '/openapi.json']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(200);
    }
    expect(validateMock).not.toHaveBeenCalled();
  });
});

// ADS-1327: /metrics was unauthenticated inside the docker network with no
// opt-in gate at all. METRICS_BEARER_TOKEN is optional — unset, the
// endpoint stays exactly as public as before (a deployment that only
// reaches it from a trusted internal scraper network need not set it).
describe('registerAuthenticate — /metrics bearer token (ADS-1327)', () => {
  let app: FastifyInstance;
  let validateMock: ReturnType<typeof vi.fn>;

  afterEach(async () => {
    await app.close();
  });

  it('stays fully public when METRICS_BEARER_TOKEN is unset (unchanged default)', async () => {
    const m = makeAuthClient();
    validateMock = m.validateMock;
    app = await makeApp(m.client);

    const res = await app.inject({ method: 'GET', url: '/metrics' });
    expect(res.statusCode).toBe(200);
    expect(validateMock).not.toHaveBeenCalled();
  });

  it('401s a request with no Authorization header when METRICS_BEARER_TOKEN is set', async () => {
    const m = makeAuthClient();
    app = await makeApp(m.client, undefined, undefined, quietLogger, 'shhh-scrape-me');

    const res = await app.inject({ method: 'GET', url: '/metrics' });
    expect(res.statusCode).toBe(401);
  });

  it('401s a request with the wrong bearer token', async () => {
    const m = makeAuthClient();
    app = await makeApp(m.client, undefined, undefined, quietLogger, 'shhh-scrape-me');

    const res = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: 'Bearer wrong-token' },
    });
    expect(res.statusCode).toBe(401);
  });

  it.each([
    ['same length, last byte differs', 'Bearer shhh-scrape-mf'],
    ['longer than the secret', 'Bearer shhh-scrape-me-and-more'],
    ['equal char count but different byte length', 'Bearer shhh-scrape-é'],
  ])('401s without throwing when the bearer token is %s (ADS-1377)', async (_label, header) => {
    const m = makeAuthClient();
    app = await makeApp(m.client, undefined, undefined, quietLogger, 'shhh-scrape-me');

    const res = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: header },
    });
    expect(res.statusCode).toBe(401);
  });

  it('200s and skips ValidateToken when the bearer token matches', async () => {
    const m = makeAuthClient();
    validateMock = m.validateMock;
    app = await makeApp(m.client, undefined, undefined, quietLogger, 'shhh-scrape-me');

    const res = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: 'Bearer shhh-scrape-me' },
    });
    expect(res.statusCode).toBe(200);
    expect(validateMock).not.toHaveBeenCalled();
  });

  it('does not gate other infra endpoints (/health, /openapi.json) behind the metrics token', async () => {
    const m = makeAuthClient();
    app = await makeApp(m.client, undefined, undefined, quietLogger, 'shhh-scrape-me');

    for (const url of ['/health/simple', '/openapi.json']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(200);
    }
  });
});

describe('registerAuthenticate — token validation errors', () => {
  let app: FastifyInstance;
  let validateMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    const m = makeAuthClient();
    validateMock = m.validateMock;
    app = await makeApp(m.client);
  });

  afterEach(async () => {
    await app.close();
  });

  it('returns 401 on a protected route when ValidateToken returns UNAUTHENTICATED', async () => {
    // grpc-js status.UNAUTHENTICATED = 16
    validateMock.mockRejectedValueOnce(Object.assign(new Error('expired'), { code: 16 }));

    const res = await app.inject({
      method: 'GET',
      url: '/api/echo',
      headers: { authorization: 'Bearer expired.token' },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'invalid token' });
  });

  it('returns 500 on a protected route when ValidateToken throws an unrelated error', async () => {
    validateMock.mockRejectedValueOnce(new Error('network unreachable'));

    const res = await app.inject({
      method: 'GET',
      url: '/api/echo',
      headers: { authorization: 'Bearer bad.token' },
    });

    expect(res.statusCode).toBe(500);
  });

  it('ignores a malformed Authorization header (no Bearer prefix)', async () => {
    // A malformed header yields no token, so on a public route the request
    // proceeds unauthenticated and ValidateToken is never called with garbage.
    // (On a protected route the same no-token state is 401'd by the backstop —
    // covered separately.)
    const res = await app.inject({
      method: 'GET',
      url: '/api/public-echo',
      headers: { authorization: 'not-bearer-format' },
    });
    expect(res.statusCode).toBe(200);
    expect(validateMock).not.toHaveBeenCalled();
  });
});

describe('registerAuthenticate — tokenless backstop (ADS-1255)', () => {
  let app: FastifyInstance;
  let validateMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    const m = makeAuthClient();
    validateMock = m.validateMock;
    app = await makeApp(m.client);
  });

  afterEach(async () => {
    await app.close();
  });

  it('401s a tokenless request to a protected route (no config.public)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/echo' });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'authentication required' });
    // Rejected before any upstream call — no token to validate.
    expect(validateMock).not.toHaveBeenCalled();
  });

  it('passes a tokenless request through to a route marked config.public', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/public-echo' });

    expect(res.statusCode).toBe(200);
    expect(validateMock).not.toHaveBeenCalled();
    // The strip still ran; no principal was stamped.
    expect((res.json() as ValidatedHeaders)['x-user-id']).toBeUndefined();
  });

  it('401s a tokenless mutation even when a sibling GET on the same path is public', async () => {
    // Distinct from the public GET /api/public-echo above: a route that did
    // not opt in stays protected. This is the property a URL-prefix allowlist
    // could not provide (GET public + POST protected on one path).
    const res = await app.inject({ method: 'POST', url: '/api/echo' });
    expect(res.statusCode).toBe(401);
  });
});

describe('registerAuthenticate — signed principal token (ADS-800)', () => {
  const SIGNING_KEY = 'gateway-test-signing-key';

  it('strips a client-supplied x-principal-token even when no signing key is configured', async () => {
    const { client } = makeAuthClient();
    const app = await makeApp(client);
    try {
      // Public route: a tokenless request reaches the handler so we can assert
      // the forged principal token was stripped (a protected route would 401).
      const res = await app.inject({
        method: 'GET',
        url: '/api/public-echo',
        headers: { 'x-principal-token': 'forged.token' },
      });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { principalToken: string | null }).principalToken).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('stamps a verifiable x-principal-token over the validated principal when a key is configured', async () => {
    const { client, validateMock } = makeAuthClient();
    validateMock.mockResolvedValueOnce(VALIDATED_RES);
    const app = await makeApp(client, SIGNING_KEY);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/echo',
        headers: {
          authorization: 'Bearer good.token',
          // Forged token alongside a valid bearer: must be replaced.
          'x-principal-token': 'forged.token',
        },
      });
      expect(res.statusCode).toBe(200);
      const { principalToken } = res.json() as { principalToken: string | null };
      expect(principalToken).not.toBeNull();
      expect(principalToken).not.toBe('forged.token');
      const principal = verifyPrincipalToken(String(principalToken), SIGNING_KEY);
      expect(principal.userId).toBe('usr-1');
      expect(principal.roles).toEqual(['rescue_staff', 'admin']);
      expect(principal.permissions).toEqual(['pets.read', 'pets.update']);
      expect(principal.rescueId).toBe('rsc-1');
    } finally {
      await app.close();
    }
  });

  it('does not stamp x-principal-token when no signing key is configured', async () => {
    const { client, validateMock } = makeAuthClient();
    validateMock.mockResolvedValueOnce(VALIDATED_RES);
    const app = await makeApp(client);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/echo',
        headers: { authorization: 'Bearer good.token' },
      });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { principalToken: string | null }).principalToken).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('does not stamp x-principal-token for an unauthenticated request even with a key', async () => {
    const { client, validateMock } = makeAuthClient();
    const app = await makeApp(client, SIGNING_KEY);
    try {
      // Public route so the tokenless request is not backstopped; even so, with
      // no validated principal nothing is signed.
      const res = await app.inject({ method: 'GET', url: '/api/public-echo' });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { principalToken: string | null }).principalToken).toBeNull();
      expect(validateMock).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});

describe('registerAuthenticate — log redaction (ADS-1295)', () => {
  it('does not log the raw query string when rejecting a tokenless request on a protected path', async () => {
    const { client } = makeAuthClient();
    const { logger, events } = makeSpyLogger();
    const app = await makeApp(client, undefined, undefined, logger);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/echo?email=victim@example.com',
      });

      expect(res.statusCode).toBe(401);
      expect(events.filter(e => e.level === 'warn')).toHaveLength(1);
      const meta = events.find(e => e.level === 'warn')?.meta ?? {};
      expect(meta.route).toBe('/api/echo');
      expect(JSON.stringify(meta)).not.toContain('victim@example.com');
    } finally {
      await app.close();
    }
  });

  it('does not log the raw query string when rejecting an invalid/expired token', async () => {
    const { client, validateMock } = makeAuthClient();
    validateMock.mockRejectedValueOnce(Object.assign(new Error('expired'), { code: 16 }));
    const { logger, events } = makeSpyLogger();
    const app = await makeApp(client, undefined, undefined, logger);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/echo?token=super-secret-value',
        headers: { authorization: 'Bearer expired.token' },
      });

      expect(res.statusCode).toBe(401);
      expect(events.filter(e => e.level === 'warn')).toHaveLength(1);
      const meta = events.find(e => e.level === 'warn')?.meta ?? {};
      expect(meta.route).toBe('/api/echo');
      expect(JSON.stringify(meta)).not.toContain('super-secret-value');
    } finally {
      await app.close();
    }
  });

  it('does not log the raw query string when ValidateToken throws an unrelated (500) error', async () => {
    const { client, validateMock } = makeAuthClient();
    validateMock.mockRejectedValueOnce(new Error('network unreachable'));
    const { logger, events } = makeSpyLogger();
    const app = await makeApp(client, undefined, undefined, logger);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/echo?token=super-secret-value',
        headers: { authorization: 'Bearer bad.token' },
      });

      expect(res.statusCode).toBe(500);
      expect(events.filter(e => e.level === 'error')).toHaveLength(1);
      const meta = events.find(e => e.level === 'error')?.meta ?? {};
      expect(meta.route).toBe('/api/echo');
      expect(JSON.stringify(meta)).not.toContain('super-secret-value');
    } finally {
      await app.close();
    }
  });

  it('does not log the raw query string when a token validates but returns no principal', async () => {
    const { client, validateMock } = makeAuthClient();
    // Contract-drift guard: ValidateToken resolves without throwing but
    // omits `principal` — see the 'shouldn't happen' branch in authenticate.ts.
    validateMock.mockResolvedValueOnce({ expiresAt: '2026-06-05T18:30:00Z' } as never);
    const { logger, events } = makeSpyLogger();
    const app = await makeApp(client, undefined, undefined, logger);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/echo?email=victim@example.com',
        headers: { authorization: 'Bearer good.token' },
      });

      expect(res.statusCode).toBe(401);
      expect(events.filter(e => e.level === 'warn')).toHaveLength(1);
      const meta = events.find(e => e.level === 'warn')?.meta ?? {};
      expect(meta.route).toBe('/api/echo');
      expect(JSON.stringify(meta)).not.toContain('victim@example.com');
    } finally {
      await app.close();
    }
  });
});

describe('registerAuthenticate — rescue admin permissions (#2451)', () => {
  const KEY = 'k'.repeat(40);
  const ADMIN_ONLY = [
    'staff.create',
    'staff.update',
    'staff.delete',
    'staff.suspend',
    'rescues.update',
    'staff.admin.manage',
  ];

  const principalOf = (
    userId: string,
    role: AuthV1.UserRole = AuthV1.UserRole.USER_ROLE_RESCUE_STAFF,
    rescueId = ''
  ): ValidateTokenResponse => ({
    principal: { userId, roles: [role], permissions: ['pets.create', 'staff.read'], rescueId },
    expiresAt: '2026-06-05T18:30:00Z',
  });

  const run = async (opts: {
    userId: string;
    role?: AuthV1.UserRole;
    rescueId?: string;
    membership: () => Promise<unknown>;
  }) => {
    const { client, validateMock } = makeAuthClient();
    validateMock.mockResolvedValue(principalOf(opts.userId, opts.role, opts.rescueId));
    const { client: rescueClient } = makeRescueClient(opts.membership);
    const app = await makeApp(client, KEY, rescueClient);
    const get = async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/echo',
        headers: { authorization: 'Bearer good.token' },
      });
      const body = res.json() as {
        permissions: string | null;
        rescueId: string | null;
        principalToken: string | null;
      };
      return {
        permissions: (body.permissions ?? '').split(',').filter(Boolean),
        rescueId: body.rescueId,
        tokenPermissions: verifyPrincipalToken(String(body.principalToken), KEY).permissions,
      };
    };
    return { app, get };
  };

  it('adds the admin-only permissions for an admin of the rescue, on the header and the signed token', async () => {
    const { app, get } = await run({
      userId: 'usr-admin-a',
      membership: async () => ({ staffMember: { rescueId: 'rsc-1', isAdmin: true } }),
    });
    try {
      const result = await get();
      expect(result.permissions).toEqual(expect.arrayContaining(['pets.create', ...ADMIN_ONLY]));
      expect(result.tokenPermissions).toEqual(expect.arrayContaining(ADMIN_ONLY));
    } finally {
      await app.close();
    }
  });

  it('adds nothing for staff who are not admins', async () => {
    const { app, get } = await run({
      userId: 'usr-plain-a',
      membership: async () => ({ staffMember: { rescueId: 'rsc-1', isAdmin: false } }),
    });
    try {
      const result = await get();
      expect(result.permissions).toEqual(['pets.create', 'staff.read']);
      expect(result.tokenPermissions).toEqual(['pets.create', 'staff.read']);
    } finally {
      await app.close();
    }
  });

  it('ignores the admin flag for a volunteer', async () => {
    const { app, get } = await run({
      userId: 'usr-volunteer-admin',
      role: AuthV1.UserRole.USER_ROLE_RESCUE_VOLUNTEER,
      membership: async () => ({ staffMember: { rescueId: 'rsc-1', isAdmin: true } }),
    });
    try {
      const result = await get();
      for (const permission of ADMIN_ONLY) {
        expect(result.permissions).not.toContain(permission);
      }
    } finally {
      await app.close();
    }
  });

  it('still grants admin permissions when the principal already carries a rescue id', async () => {
    const { app, get } = await run({
      userId: 'usr-admin-with-rescue',
      rescueId: 'rsc-from-auth',
      membership: async () => ({ staffMember: { rescueId: 'rsc-1', isAdmin: true } }),
    });
    try {
      const result = await get();
      expect(result.rescueId).toBe('rsc-from-auth');
      expect(result.permissions).toEqual(expect.arrayContaining(ADMIN_ONLY));
    } finally {
      await app.close();
    }
  });

  it('adds nothing when the membership lookup fails (privileges fail closed)', async () => {
    const { app, get } = await run({
      userId: 'usr-admin-lookup-fails',
      membership: async () => {
        throw Object.assign(new Error('rescue service down'), { code: 14 });
      },
    });
    try {
      const result = await get();
      expect(result.permissions).toEqual(['pets.create', 'staff.read']);
    } finally {
      await app.close();
    }
  });

  it('adds nothing for a user with no membership', async () => {
    const { app, get } = await run({
      userId: 'usr-no-membership',
      membership: async () => {
        throw Object.assign(new Error('no membership'), { code: 5 });
      },
    });
    try {
      expect((await get()).permissions).toEqual(['pets.create', 'staff.read']);
    } finally {
      await app.close();
    }
  });

  it('drops the admin permissions on the next request once the cached membership is invalidated', async () => {
    let isAdmin = true;
    const { app, get } = await run({
      userId: 'usr-demoted',
      membership: async () => ({ staffMember: { rescueId: 'rsc-1', isAdmin } }),
    });
    try {
      expect((await get()).permissions).toEqual(expect.arrayContaining(ADMIN_ONLY));
      isAdmin = false;
      expect((await get()).permissions).toEqual(expect.arrayContaining(ADMIN_ONLY)); // still cached
      invalidateRescueIdCache('usr-demoted');
      expect((await get()).permissions).toEqual(['pets.create', 'staff.read']);
    } finally {
      await app.close();
    }
  });

  it('does not duplicate a permission the principal already holds', async () => {
    const { client, validateMock } = makeAuthClient();
    validateMock.mockResolvedValue({
      principal: {
        userId: 'usr-admin-dup',
        roles: [AuthV1.UserRole.USER_ROLE_RESCUE_STAFF],
        permissions: ['staff.create', 'pets.create'],
        rescueId: '',
      },
      expiresAt: '2026-06-05T18:30:00Z',
    });
    const { client: rescueClient } = makeRescueClient(async () => ({
      staffMember: { rescueId: 'rsc-1', isAdmin: true },
    }));
    const app = await makeApp(client, KEY, rescueClient);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/echo',
        headers: { authorization: 'Bearer good.token' },
      });
      const permissions = (res.json() as { permissions: string }).permissions.split(',');
      expect(permissions.filter(p => p === 'staff.create')).toHaveLength(1);
    } finally {
      await app.close();
    }
  });
});
