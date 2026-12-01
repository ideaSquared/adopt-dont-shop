import { EventEmitter } from 'events';
import { describe, expect, it, vi } from 'vitest';
import { getDevProxy } from '../../../../vite.shared.config';

const STAGING = 'https://staging.adoptdontshop.app';

type FakeResponse = { statusCode: number; headers: Record<string, string | string[] | undefined> };

// Runs a response from the proxied backend through the proxy's response hook, the way
// Vite's dev server does before it hands the response to the browser.
const receive = (env: NodeJS.ProcessEnv, response: FakeResponse): FakeResponse => {
  const proxy = new EventEmitter();
  getDevProxy(env)['/api'].configure?.(proxy as never, {});
  proxy.emit('proxyRes', response);
  return response;
};

describe('getDevProxy', () => {
  describe('against the local gateway (default)', () => {
    it('forwards the API paths to the gateway on the host', () => {
      const proxy = getDevProxy({});
      expect(Object.keys(proxy)).toEqual(['/api', '/health', '/monitoring']);
      expect(proxy['/api'].target).toBe('http://127.0.0.1:4000');
    });

    it('reaches the gateway by its compose name inside Docker', () => {
      expect(getDevProxy({ DOCKER_ENV: 'true' })['/api'].target).toBe(
        'http://service-gateway:4000'
      );
    });
  });

  describe('against a remote environment (DEV_PROXY_TARGET)', () => {
    const env = { DEV_PROXY_TARGET: STAGING, DEV_PROXY_ACCESS_TOKEN: 'jwt' };

    it('forwards everything the SPA asks the backend for, sockets and uploads included', () => {
      const proxy = getDevProxy(env);
      expect(Object.keys(proxy)).toEqual([
        '/api',
        '/health',
        '/monitoring',
        '/socket.io',
        '/uploads',
        '/uploads-signed',
      ]);
      expect(Object.values(proxy).every((route) => route.target === STAGING)).toBe(true);
      expect(proxy['/socket.io'].ws).toBe(true);
    });

    // The gateway rejects socket handshakes whose Origin is not in CORS_ORIGIN, and
    // Cloudflare Access refuses requests without the developer's token.
    it('presents the request as coming from the remote origin, with the Access token', () => {
      expect(getDevProxy(env)['/api'].headers).toEqual({
        origin: STAGING,
        'cf-access-token': 'jwt',
      });
    });

    // Staging marks every cookie Secure; not every browser stores those on http://localhost.
    it('lets the browser keep the session cookies on http://localhost', () => {
      const response = receive(env, {
        statusCode: 200,
        headers: {
          'set-cookie': ['accessToken=abc; Path=/; HttpOnly; Secure; SameSite=Lax', 'hasSession=1'],
        },
      });
      expect(response.headers['set-cookie']).toEqual([
        'accessToken=abc; Path=/; HttpOnly; SameSite=Lax',
        'hasSession=1',
      ]);
    });

    it('answers 401 instead of redirecting the SPA to the Access login page', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const response = receive(env, {
        statusCode: 302,
        headers: { location: 'https://ideasquared.cloudflareaccess.com/cdn-cgi/access/login/x' },
      });
      expect(response.statusCode).toBe(401);
      expect(response.headers.location).toBeUndefined();
      expect(warn).toHaveBeenCalledOnce();
      warn.mockRestore();
    });

    it("leaves the backend's own redirects alone", () => {
      const response = receive(env, {
        statusCode: 302,
        headers: { location: '/api/v1/elsewhere' },
      });
      expect(response.statusCode).toBe(302);
      expect(response.headers.location).toBe('/api/v1/elsewhere');
    });
  });
});
