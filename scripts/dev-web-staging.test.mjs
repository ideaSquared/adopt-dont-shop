import { describe, expect, it } from 'vitest';

import { childEnv, isTokenUsable, resolveApps } from './dev-web-staging.mjs';

const jwt = payload => `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;

describe('resolveApps', () => {
  it('starts every app, the dev app included, when none is named', () => {
    expect(resolveApps([]).map(app => app.name)).toEqual(['client', 'admin', 'rescue', 'dev']);
  });

  it('pairs each named app with its own staging hostname', () => {
    expect(resolveApps(['admin'])).toEqual([
      {
        name: 'admin',
        pkg: '@adopt-dont-shop/app.admin',
        origin: 'https://staging-admin.adoptdontshop.app',
      },
    ]);
  });

  it('refuses an app that does not exist', () => {
    expect(() => resolveApps(['mobile'])).toThrow(/mobile/);
  });
});

describe('childEnv', () => {
  const [client] = resolveApps(['client']);
  const [dev] = resolveApps(['dev']);

  // .env points the apps straight at the local gateway; staging mode has to
  // send them back through the Vite proxy (same origin), sockets included.
  it('routes the app through the Vite proxy to staging', () => {
    const env = childEnv(
      { PATH: '/bin', VITE_API_BASE_URL: 'http://localhost:4000' },
      client,
      'jwt',
      'gho_token'
    );
    expect(env).toEqual({
      PATH: '/bin',
      VITE_API_BASE_URL: '',
      VITE_WS_BASE_URL: '',
      DEV_PROXY_TARGET: 'https://staging.adoptdontshop.app',
      DEV_PROXY_ACCESS_TOKEN: 'jwt',
    });
  });

  // The dev app runs the demo recipes through the ops contract on staging-api,
  // which checks a GitHub token rather than the Access session.
  it('gives the dev app the staging ops service and the GitHub token', () => {
    expect(childEnv({}, dev, 'jwt', 'gho_token')).toMatchObject({
      DEV_PROXY_TARGET: 'https://staging.adoptdontshop.app',
      DEV_OPS_TARGET: 'https://staging-api.adoptdontshop.app',
      DEV_OPS_TOKEN: 'gho_token',
    });
  });
});

describe('isTokenUsable', () => {
  const now = 1_000_000;

  it('accepts a token that has not expired', () => {
    expect(isTokenUsable(jwt({ exp: now / 1000 + 3600 }), now)).toBe(true);
  });

  it('rejects an expired token so the developer is sent to log in again', () => {
    expect(isTokenUsable(jwt({ exp: now / 1000 - 1 }), now)).toBe(false);
  });

  it('rejects output that is not a token', () => {
    expect(isTokenUsable('Unable to find token for provided application.', now)).toBe(false);
    expect(isTokenUsable('', now)).toBe(false);
  });
});
