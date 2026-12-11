import { existsSync } from 'fs';
import path, { resolve } from 'path';
import type { Plugin, ProxyOptions } from 'vite';

/**
 * Get development aliases for all workspace libraries
 * This allows apps to import library source files directly in development
 * for hot reloading without needing to rebuild library containers
 */
export function getLibraryAliases(appDir: string, mode: string) {
  // lib.components is compiled from source in every mode. Its prebuilt dist
  // ships the vanilla-extract CSS as a separate file no bundle imports (and
  // its theme build overwrites that file), so a production build against dist
  // rendered unstyled. The app's own vanillaExtractPlugin compiles the .css.ts
  // files, exactly as in dev. scripts/check-css-vars.mjs guards this.
  const componentsAlias = {
    '@adopt-dont-shop/lib.components': resolve(appDir, '../../packages/lib.components/src'),
  };

  if (mode !== 'development') {
    return componentsAlias;
  }

  const libraryAliases = {
    ...componentsAlias,
    '@adopt-dont-shop/lib.account': resolve(appDir, '../../packages/lib.account/src'),
    '@adopt-dont-shop/lib.analytics': resolve(appDir, '../../packages/lib.analytics/src'),
    '@adopt-dont-shop/lib.api': resolve(appDir, '../../packages/lib.api/src'),
    '@adopt-dont-shop/lib.applications': resolve(appDir, '../../packages/lib.applications/src'),
    '@adopt-dont-shop/lib.audit-logs': resolve(appDir, '../../packages/lib.audit-logs/src'),
    '@adopt-dont-shop/lib.auth': resolve(appDir, '../../packages/lib.auth/src'),
    '@adopt-dont-shop/lib.av-scan': resolve(appDir, '../../packages/lib.av-scan/src'),
    '@adopt-dont-shop/lib.chat': resolve(appDir, '../../packages/lib.chat/src'),
    '@adopt-dont-shop/lib.dev-tools': resolve(appDir, '../../packages/lib.dev-tools/src'),
    '@adopt-dont-shop/lib.discovery': resolve(appDir, '../../packages/lib.discovery/src'),
    '@adopt-dont-shop/lib.embed-widget': resolve(appDir, '../../packages/lib.embed-widget/src'),
    '@adopt-dont-shop/lib.feature-flags': resolve(appDir, '../../packages/lib.feature-flags/src'),
    '@adopt-dont-shop/lib.legal': resolve(appDir, '../../packages/lib.legal/src'),
    '@adopt-dont-shop/lib.matching': resolve(appDir, '../../packages/lib.matching/src'),
    '@adopt-dont-shop/lib.moderation': resolve(appDir, '../../packages/lib.moderation/src'),
    '@adopt-dont-shop/lib.notifications': resolve(appDir, '../../packages/lib.notifications/src'),
    '@adopt-dont-shop/lib.observability': resolve(appDir, '../../packages/lib.observability/src'),
    '@adopt-dont-shop/lib.permissions': resolve(appDir, '../../packages/lib.permissions/src'),
    '@adopt-dont-shop/lib.support-tickets': resolve(
      appDir,
      '../../packages/lib.support-tickets/src'
    ),
    '@adopt-dont-shop/lib.types': resolve(appDir, '../../packages/lib.types/src'),
    '@adopt-dont-shop/lib.pets': resolve(appDir, '../../packages/lib.pets/src'),
    '@adopt-dont-shop/lib.rescue': resolve(appDir, '../../packages/lib.rescue/src'),
    '@adopt-dont-shop/lib.search': resolve(appDir, '../../packages/lib.search/src'),
    '@adopt-dont-shop/lib.utils': resolve(appDir, '../../packages/lib.utils/src'),
    '@adopt-dont-shop/lib.validation': resolve(appDir, '../../packages/lib.validation/src'),
    '@adopt-dont-shop/lib.invitations': resolve(appDir, '../../packages/lib.invitations/src'),
  };

  return libraryAliases;
}

/**
 * ADS-761: Vanilla-Extract CSS stub used by the three app vitest configs.
 *
 * Stubs all Vanilla-Extract .css.ts modules with callable Proxy factories so
 * vitest does not need to evaluate the real vanilla-extract pipeline. Handles
 * both `import styles from '...'` (default) and `import * as styles from '...'`
 * (namespace) by discovering named exports via regex.
 */
export const veCssMock: Plugin = {
  name: 've-css-stub',
  enforce: 'pre',

  resolveId(id, importer) {
    if (!importer || !id.endsWith('.css') || id.endsWith('.module.css')) {
      return;
    }
    const base = id.startsWith('.') ? path.resolve(path.dirname(importer), id) : id;
    if (existsSync(base + '.ts')) {
      return base + '.ts';
    }
    return `\0ve-stub:${id}`;
  },

  load(id) {
    if (id.startsWith('\0ve-stub:')) {
      return 'export default {};';
    }
  },

  transform(code, id) {
    if (!id.endsWith('.css.ts')) {
      return;
    }
    const names: string[] = [];
    const re = /^export\s+(?:const|let|var|function)\s+(\w+)/gm;
    let m;
    while ((m = re.exec(code)) !== null) {
      names.push(m[1]);
    }

    const factory = `function _p(){const f=(..._a)=>'';return new Proxy(f,{get:(_,k)=>typeof k==='string'?_p():f[k],apply:()=>''});}`;
    const named = names.map(n => `export const ${n}=_p();`).join('\n');
    return { code: `${factory}\n${named}\nexport default _p();`, map: null };
  },
};

/**
 * Standard app aliases for internal imports
 */
export function getAppAliases(appDir: string) {
  return {
    '@': resolve(appDir, './src'),
    '@/components': resolve(appDir, './src/components'),
    '@/hooks': resolve(appDir, './src/hooks'),
    '@/utils': resolve(appDir, './src/utils'),
    '@/types': resolve(appDir, './src/types'),
    '@/services': resolve(appDir, './src/services'),
    '@/contexts': resolve(appDir, './src/contexts'),
    '@/pages': resolve(appDir, './src/pages'),
  };
}

/**
 * Navigations the PWA service worker (client and rescue) must never answer with the cached app
 * shell. Cloudflare Access finishes a staging sign-in by sending the browser through
 * /cdn-cgi/access/authorized on every hostname of the application, starting with
 * staging.adoptdontshop.app; a service worker that served index.html there stopped the sign-in,
 * so a hostname with no Access cookie yet (staging-simulator, staging-mail) could never be reached.
 */
export const PWA_NAVIGATE_FALLBACK_DENYLIST: RegExp[] = [/^\/cdn-cgi\//];

/**
 * Keeps a plugin's `transform` hook away from node_modules. Wrap `vanillaExtractPlugin()` with it:
 * vanilla-extract claims every `*.css.js` file, and a dependency that ships plain modules under
 * that name (@sentry/feedback 11 does) fails the build with "Invalid exports".
 */
export function skipNodeModules(plugins: Plugin[]): Plugin[] {
  return plugins.map(plugin => {
    const { transform } = plugin;
    if (typeof transform !== 'function') {
      return plugin;
    }
    return {
      ...plugin,
      transform(code, id, options) {
        return id.includes('/node_modules/') ? null : transform.call(this, code, id, options);
      },
    };
  });
}

// Paths the SPAs ask the backend for. Against the local stack the apps reach the gateway
// directly for sockets and uploads (VITE_WS_BASE_URL / VITE_API_BASE_URL in .env); against a
// remote environment everything goes through the proxy, so those paths are forwarded too.
const GATEWAY_PATHS = ['/api', '/health', '/monitoring'];
const REMOTE_ONLY_PATHS = ['/socket.io', '/uploads', '/uploads-signed'];

const isAccessLoginRedirect = (location: string | undefined): boolean =>
  location !== undefined && /^https:\/\/[^/]+\.cloudflareaccess\.com\//.test(location);

/**
 * The dev server's proxy to the backend, shared by the three apps.
 *
 * Default: the local gateway on port 4000, by its compose service name in Docker and on
 * 127.0.0.1 natively. The literal matters: the gateway binds 0.0.0.0 (IPv4 only), so on an
 * IPv6-first host `localhost` resolves to ::1 first and is refused (see docs/DOCKER.md).
 *
 * With DEV_PROXY_TARGET set (`pnpm dev:web:staging`), a deployed environment instead, so the
 * apps run with no local backend. Three things make a remote backend accept a browser on
 * http://localhost:
 *   - Origin is rewritten to the target: the gateway refuses socket handshakes from an origin
 *     that is not in its CORS_ORIGIN.
 *   - DEV_PROXY_ACCESS_TOKEN is sent as `cf-access-token`: staging sits behind Cloudflare Access.
 *   - `Secure` is dropped from Set-Cookie: staging pins it, and not every browser stores a
 *     Secure cookie for http://localhost.
 */
export function getDevProxy(env: NodeJS.ProcessEnv): Record<string, ProxyOptions> {
  const remoteTarget = env.DEV_PROXY_TARGET;

  if (!remoteTarget) {
    const isDocker = env.DOCKER_ENV === 'true' || env.NODE_ENV === 'production';
    const target = `http://${isDocker ? 'service-gateway' : '127.0.0.1'}:4000`;
    return Object.fromEntries(
      GATEWAY_PATHS.map(route => [route, { target, changeOrigin: true, secure: false }])
    );
  }

  const accessToken = env.DEV_PROXY_ACCESS_TOKEN;
  const headers = {
    origin: remoteTarget,
    ...(accessToken ? { 'cf-access-token': accessToken } : {}),
  };

  const configure: ProxyOptions['configure'] = proxy => {
    // The proxy library hands over the response to edit in place; there is no way to return
    // a replacement.
    proxy.on('proxyRes', proxyRes => {
      const cookies = proxyRes.headers['set-cookie'];
      if (cookies) {
        proxyRes.headers['set-cookie'] = cookies.map(cookie => cookie.replace(/;\s*Secure/gi, ''));
      }
      // An expired Access session answers every request with a redirect to the login page,
      // which the SPA's fetch cannot follow. Say what happened instead.
      if (isAccessLoginRedirect(proxyRes.headers.location)) {
        proxyRes.statusCode = 401;
        proxyRes.statusMessage = 'Unauthorized';
        delete proxyRes.headers.location;
        console.warn('Cloudflare Access session expired: restart `pnpm dev:web:staging`.');
      }
    });
  };

  return Object.fromEntries(
    [...GATEWAY_PATHS, ...REMOTE_ONLY_PATHS].map(route => [
      route,
      { target: remoteTarget, changeOrigin: true, ws: route === '/socket.io', headers, configure },
    ])
  );
}

/**
 * The dev server's proxy to the ops service's shared contract (`/ops/v1`), used by apps/dev
 * to run the demo recipes.
 *
 * Default: the local ops service on 127.0.0.1:4100, which in dev (OPS_AUTH_MODE=local) accepts
 * any bearer token. With DEV_OPS_TARGET and DEV_OPS_TOKEN set (`pnpm dev:web:staging`), a deployed
 * environment and the developer's GitHub token. The token is added here, on the dev server, so it
 * never reaches the browser.
 */
export function getOpsProxy(env: NodeJS.ProcessEnv): Record<string, ProxyOptions> {
  return {
    '/ops/v1': {
      target: env.DEV_OPS_TARGET ?? 'http://127.0.0.1:4100',
      changeOrigin: true,
      headers: { authorization: `Bearer ${env.DEV_OPS_TOKEN ?? 'local-dev'}` },
    },
  };
}
