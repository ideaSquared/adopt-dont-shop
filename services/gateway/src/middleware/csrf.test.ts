import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeTestLogger, quietLogger } from '../../test/helpers/test-logger.js';
import { CSRF_COOKIE_NAME, registerCsrfProtection, verifyCsrfToken } from './csrf.js';

async function makeApp(
  logger: Parameters<typeof registerCsrfProtection>[1]['logger'] = quietLogger
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(cookie);
  registerCsrfProtection(app, { logger });
  app.get('/api/v1/things', async () => ({ ok: true }));
  app.post('/api/v1/things', async () => ({ created: true }));
  app.put('/api/v1/things', async () => ({ updated: true }));
  app.patch('/api/v1/things', async () => ({ patched: true }));
  app.delete('/api/v1/things', async () => ({ deleted: true }));
  return app;
}

describe('CSRF protection — opportunistic double-submit enforcement (ADS-919 Phase 0)', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await makeApp();
  });

  afterEach(async () => {
    await app.close();
  });

  it('does not enforce GET requests even with a mismatched cookie/header', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/things',
      headers: { cookie: `${CSRF_COOKIE_NAME}=abc` },
    });
    expect(res.statusCode).toBe(200);
  });

  it('lets a state-changing request through when NO csrfToken cookie is present', async () => {
    // This is the "not enforced yet" bucket per the module comment —
    // every existing route/test in the gateway never sets this cookie,
    // so this behaviour keeps them working unmodified.
    const res = await app.inject({ method: 'POST', url: '/api/v1/things' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ created: true });
  });

  it('accepts a state-changing request when the header matches the cookie', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/things',
      headers: {
        cookie: `${CSRF_COOKIE_NAME}=matching-token-123`,
        'x-csrf-token': 'matching-token-123',
      },
    });
    expect(res.statusCode).toBe(200);
  });

  it('rejects with 403 when the cookie is present but the header is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/things',
      headers: { cookie: `${CSRF_COOKIE_NAME}=matching-token-123` },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'invalid csrf token' });
  });

  it('rejects with 403 when the cookie and header values do not match', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/things',
      headers: {
        cookie: `${CSRF_COOKIE_NAME}=matching-token-123`,
        'x-csrf-token': 'a-different-token',
      },
    });
    expect(res.statusCode).toBe(403);
  });

  it.each(['PUT', 'PATCH', 'DELETE'] as const)(
    'enforces %s the same way as POST once the cookie is present',
    async method => {
      const rejected = await app.inject({
        method,
        url: '/api/v1/things',
        headers: { cookie: `${CSRF_COOKIE_NAME}=matching-token-123` },
      });
      expect(rejected.statusCode).toBe(403);

      const accepted = await app.inject({
        method,
        url: '/api/v1/things',
        headers: {
          cookie: `${CSRF_COOKIE_NAME}=matching-token-123`,
          'x-csrf-token': 'matching-token-123',
        },
      });
      expect(accepted.statusCode).toBe(200);
    }
  );
});

// ADS-919: once auth rides along on cookies, the CSRF check must not depend
// on the browser having already fetched the CSRF cookie — an authenticated
// (accessToken-cookie-carrying) request has to be protected outright.
describe('CSRF protection — enforced when an accessToken session cookie is present (ADS-919)', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await makeApp();
  });

  afterEach(async () => {
    await app.close();
  });

  it('rejects a state-changing request that carries an accessToken cookie but no CSRF cookie/header', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/things',
      headers: { cookie: 'accessToken=session.jwt' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'invalid csrf token' });
  });

  it('rejects when the accessToken cookie is present and the CSRF header is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/things',
      headers: { cookie: 'accessToken=session.jwt; csrfToken=matching-token-123' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('accepts an authenticated mutation when the CSRF header matches the cookie', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/things',
      headers: {
        cookie: 'accessToken=session.jwt; csrfToken=matching-token-123',
        'x-csrf-token': 'matching-token-123',
      },
    });
    expect(res.statusCode).toBe(200);
  });

  it('does not enforce GET requests even with an accessToken cookie present', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/things',
      headers: { cookie: 'accessToken=session.jwt' },
    });
    expect(res.statusCode).toBe(200);
  });

  it('leaves an unauthenticated mutation (no accessToken, no csrfToken cookie) unenforced', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/things' });
    expect(res.statusCode).toBe(200);
  });
});

// ADS-1327: a Bearer-authenticated request is not a cookie-CSRF vector (a
// cross-site attacker can't get the browser to attach a custom
// Authorization header without a CORS preflight, and the gateway's CORS
// allow-list rejects untrusted origins there — see the module comment in
// csrf.ts and server.test.ts's preflight coverage). These tests prove the
// skip fires whenever the header is present — including alongside a
// session cookie, which used to be enforced — while every cookie-only path
// stays exactly as it was.
describe('CSRF protection — Bearer-authenticated requests are exempt (ADS-1327)', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await makeApp();
  });

  afterEach(async () => {
    await app.close();
  });

  it('accepts a pure-Bearer mutation with no cookies at all (unchanged)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/things',
      headers: { authorization: 'Bearer some.jwt.token' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ created: true });
  });

  it('accepts a Bearer-authenticated mutation with an accessToken session cookie and no CSRF header — previously 403', async () => {
    // This is the bug this ticket fixes: a session cookie riding alongside
    // a Bearer header used to trigger cookie-CSRF enforcement even though
    // the request is authenticated via the header, not the cookie.
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/things',
      headers: {
        authorization: 'Bearer some.jwt.token',
        cookie: 'accessToken=session.jwt',
      },
    });
    expect(res.statusCode).toBe(200);
  });

  it('accepts a Bearer-authenticated mutation with a csrfToken cookie present and no/mismatched x-csrf-token header', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/things',
      headers: {
        authorization: 'Bearer some.jwt.token',
        cookie: 'accessToken=session.jwt; csrfToken=matching-token-123',
        // deliberately no x-csrf-token header — would 403 without the skip
      },
    });
    expect(res.statusCode).toBe(200);
  });

  it('matches the Authorization header case-insensitively ("bearer" prefix)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/things',
      headers: {
        authorization: 'BEARER some.jwt.token',
        cookie: 'accessToken=session.jwt',
      },
    });
    expect(res.statusCode).toBe(200);
  });

  it.each(['PUT', 'PATCH', 'DELETE'] as const)(
    'exempts %s the same way as POST when Bearer-authenticated',
    async method => {
      const res = await app.inject({
        method,
        url: '/api/v1/things',
        headers: {
          authorization: 'Bearer some.jwt.token',
          cookie: 'accessToken=session.jwt',
        },
      });
      expect(res.statusCode).toBe(200);
    }
  );

  it('does not exempt a non-Bearer Authorization scheme — cookie enforcement still applies', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/things',
      headers: {
        authorization: 'Basic dXNlcjpwYXNz',
        cookie: 'accessToken=session.jwt',
      },
    });
    expect(res.statusCode).toBe(403);
  });

  it('does not exempt a bare "Bearer" header with no token — cookie enforcement still applies', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/things',
      headers: {
        authorization: 'Bearer',
        cookie: 'accessToken=session.jwt',
      },
    });
    expect(res.statusCode).toBe(403);
  });

  it('still rejects a cookie-only mutation with no Authorization header and no CSRF header (unchanged)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/things',
      headers: { cookie: 'accessToken=session.jwt; csrfToken=matching-token-123' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('still accepts the cookie-only double-submit flow when the x-csrf-token header matches (unchanged)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/things',
      headers: {
        cookie: 'accessToken=session.jwt; csrfToken=matching-token-123',
        'x-csrf-token': 'matching-token-123',
      },
    });
    expect(res.statusCode).toBe(200);
  });
});

describe('verifyCsrfToken', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = Fastify({ logger: false });
    await app.register(cookie);
    app.get('/check', async req => ({ valid: verifyCsrfToken(req) }));
  });

  afterEach(async () => {
    await app.close();
  });

  it('returns false when neither cookie nor header is present', async () => {
    const res = await app.inject({ method: 'GET', url: '/check' });
    expect(res.json()).toEqual({ valid: false });
  });

  it('returns false when the header is empty', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/check',
      headers: { cookie: `${CSRF_COOKIE_NAME}=abc`, 'x-csrf-token': '' },
    });
    expect(res.json()).toEqual({ valid: false });
  });

  it('returns true when cookie and header match exactly', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/check',
      headers: { cookie: `${CSRF_COOKIE_NAME}=exact-match`, 'x-csrf-token': 'exact-match' },
    });
    expect(res.json()).toEqual({ valid: true });
  });
});

describe('CSRF protection — log redaction (ADS-1295)', () => {
  it('does not log the raw query string when rejecting a CSRF failure', async () => {
    const { logger, events } = makeTestLogger();
    const app = await makeApp(logger);
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/things?email=victim@example.com&token=super-secret-value',
        headers: { cookie: `${CSRF_COOKIE_NAME}=matching-token-123` },
      });

      expect(res.statusCode).toBe(403);
      expect(events.filter(e => e.level === 'warn')).toHaveLength(1);
      const meta = events.find(e => e.level === 'warn')?.meta ?? {};
      expect(meta.route).toBe('/api/v1/things');
      const serialized = JSON.stringify(meta);
      expect(serialized).not.toContain('victim@example.com');
      expect(serialized).not.toContain('super-secret-value');
      expect(meta.method).toBe('POST');
    } finally {
      await app.close();
    }
  });
});

describe('CSRF protection — routes that opt out with config.csrfExempt', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await makeApp();
    app.post('/api/v1/exempt', { config: { csrfExempt: true } }, async () => ({ ok: true }));
  });

  afterEach(async () => {
    await app.close();
  });

  it('accepts a mutation with session and CSRF cookies but no CSRF header on an exempt route', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/exempt',
      headers: { cookie: `accessToken=session.jwt; ${CSRF_COOKIE_NAME}=abc` },
    });
    expect(res.statusCode).toBe(200);
  });

  it('still rejects the same request on a route that does not opt out', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/things',
      headers: { cookie: `accessToken=session.jwt; ${CSRF_COOKIE_NAME}=abc` },
    });
    expect(res.statusCode).toBe(403);
  });
});
