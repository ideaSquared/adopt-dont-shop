import { afterEach, describe, expect, it, vi } from 'vitest';

import worker from '../deploy/offline-page/worker.mjs';

const visit = (path = '/', { headers, ...init } = {}) =>
  worker.fetch(
    new Request(`https://site.test${path}`, {
      ...init,
      headers: { Accept: 'text/html,*/*', ...headers },
    })
  );
const serverAnswers = answer => {
  const server = vi.fn(answer);
  vi.stubGlobal('fetch', server);
  return server;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('offline page', () => {
  it('passes the real page through while the server answers', async () => {
    serverAnswers(async () => new Response('real page'));
    const response = await visit();
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('real page');
  });

  it.each([502, 504, 521, 522, 530])('covers a page load that fails with %i', async status => {
    serverAnswers(async () => new Response('error', { status }));
    const response = await visit('/pets/1');
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('120');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.text()).toContain('back in a few minutes');
  });

  it('covers a page load when the connection fails outright', async () => {
    serverAnswers(async () => {
      throw new Error('connection refused');
    });
    expect((await visit()).status).toBe(503);
  });

  it('does not keep a visitor waiting on a silent server', async () => {
    vi.useFakeTimers();
    serverAnswers(
      (_request, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );
    const response = visit();
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await response).status).toBe(503);
  });

  it.each([404, 500, 503])("leaves the server's own %i answer alone", async status => {
    serverAnswers(async () => new Response('from the server', { status }));
    const response = await visit();
    expect(response.status).toBe(status);
    expect(await response.text()).toBe('from the server');
  });

  it.each([
    ['an API call', '/api/v1/pets', {}],
    ['an image', '/logo.png', { headers: { Accept: 'image/*' } }],
    ['a form post', '/', { method: 'POST', body: 'a=1' }],
  ])('never answers %s with the page', async (_name, path, init) => {
    serverAnswers(async () => new Response('error', { status: 522 }));
    expect((await visit(path, init)).status).toBe(522);
  });

  it("sends the server the visitor's real IP, not one the visitor claims", async () => {
    const server = serverAnswers(async () => new Response('ok'));
    await visit('/', {
      headers: { 'CF-Connecting-IP': '192.0.2.1', 'x-real-ip': '198.51.100.9' },
    });
    expect(server.mock.calls[0][0].headers.get('x-real-ip')).toBe('192.0.2.1');
  });
});
