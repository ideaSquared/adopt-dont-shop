import { describe, expect, it } from 'vitest';
import { PWA_NAVIGATE_FALLBACK_DENYLIST } from '../../../../vite.shared.config';

// Workbox's NavigationRoute serves the app shell for a navigation unless its path and query match
// one of these. Cloudflare Access finishes a sign-in by navigating to /cdn-cgi/access/authorized on
// each hostname of the application; the service worker must let that reach Cloudflare, or the
// sign-in stops on that hostname and its cookie is never set.
const servedFromCache = (pathAndQuery: string) =>
  !PWA_NAVIGATE_FALLBACK_DENYLIST.some((pattern) => pattern.test(pathAndQuery));

describe('PWA_NAVIGATE_FALLBACK_DENYLIST', () => {
  it("lets Cloudflare Access's sign-in callback reach the network", () => {
    expect(servedFromCache('/cdn-cgi/access/authorized?nonce=abc')).toBe(false);
    expect(servedFromCache('/cdn-cgi/access/logout')).toBe(false);
  });

  it("still serves the app's own routes from the app shell", () => {
    expect(servedFromCache('/')).toBe(true);
    expect(servedFromCache('/pets/123')).toBe(true);
    expect(servedFromCache('/login?next=/cdn-cgi/x')).toBe(true);
  });
});
