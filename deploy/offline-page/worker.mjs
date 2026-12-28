// Sits in front of the site on Cloudflare and answers page loads when the server
// cannot. Everything else, and every page the server does answer, passes through.
import { OFFLINE_PAGE } from './page.mjs';

const PAGE_TIMEOUT_MS = 10_000;

// 502 and 504: the gateway is up but the app behind it is not. 520-524 and 530
// come from Cloudflare when it cannot reach the server or its tunnel. Not 503:
// the gateway's own maintenance mode answers with that.
const UNREACHABLE = new Set([502, 504, 520, 521, 522, 523, 524, 530]);

// An API caller expects the API's own answer, never HTML.
const isPageLoad = request =>
  ['GET', 'HEAD'].includes(request.method) &&
  (request.headers.get('Accept') ?? '').includes('text/html') &&
  !new URL(request.url).pathname.startsWith('/api/');

const offline = request =>
  new Response(request.method === 'HEAD' ? null : OFFLINE_PAGE, {
    // 503 tells search engines that this is temporary, so they keep the page listed.
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      'Cache-Control': 'no-store',
      'Retry-After': '120',
      'X-Content-Type-Options': 'nosniff',
    },
  });

// Cloudflare fills the server's CF-Connecting-IP from x-real-ip, and nginx trusts
// it for rate limits, so never pass on an x-real-ip that the visitor sent.
function withVisitorIp(request) {
  const forwarded = new Request(request);
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) {
    forwarded.headers.set('x-real-ip', ip);
  } else {
    forwarded.headers.delete('x-real-ip');
  }
  return forwarded;
}

export default {
  async fetch(request) {
    const forwarded = withVisitorIp(request);
    if (!isPageLoad(request)) {
      return fetch(forwarded);
    }
    // Stopped once the headers arrive, so it never cuts off a page that is loading.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
    try {
      const response = await fetch(forwarded, { signal: controller.signal });
      return UNREACHABLE.has(response.status) ? offline(request) : response;
    } catch {
      return offline(request);
    } finally {
      clearTimeout(timer);
    }
  },
};
