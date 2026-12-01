import { describe, expect, it } from 'vitest';

import { childEnv, isTokenUsable, resolveApps } from './dev-web-staging.mjs';

const jwt = payload => `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;

describe('resolveApps', () => {
  it('starts all three apps when none is named', () => {
    expect(resolveApps([]).map(app => app.name)).toEqual(['client', 'admin', 'rescue']);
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
  // .env points the apps straight at the local gateway; staging mode has to
  // send them back through the Vite proxy (same origin), sockets included.
  it('routes the app through the Vite proxy to staging', () => {
    const env = childEnv(
      { PATH: '/bin', VITE_API_BASE_URL: 'http://localhost:4000' },
      'https://staging.adoptdontshop.app',
      'jwt'
    );
    expect(env).toEqual({
      PATH: '/bin',
      VITE_API_BASE_URL: '',
      VITE_WS_BASE_URL: '',
      DEV_PROXY_TARGET: 'https://staging.adoptdontshop.app',
      DEV_PROXY_ACCESS_TOKEN: 'jwt',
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
