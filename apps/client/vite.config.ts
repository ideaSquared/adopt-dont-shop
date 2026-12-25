import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import react from '@vitejs/plugin-react';
import { cpSync, existsSync } from 'fs';
import { resolve } from 'path';
import { build, defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

import {
  getDevProxy,
  getLibraryAliases,
  PWA_NAVIGATE_FALLBACK_DENYLIST,
  skipNodeModules,
} from '../../vite.shared.config';

const EMBED_WIDGET_DIR = resolve(__dirname, '../../packages/lib.embed-widget');

// Publishes the embeddable widget (packages/lib.embed-widget) at /embed/<version>/widget.js on this
// host. Every version the package builds is copied, so an old script keeps working when a new one ships.
const publishEmbedWidget = (): Plugin => ({
  name: 'publish-embed-widget',
  apply: 'build',
  writeBundle(options) {
    const source = resolve(EMBED_WIDGET_DIR, 'dist/embed');
    if (!existsSync(source)) {
      throw new Error(
        'embed widget not built: run `pnpm --filter @adopt-dont-shop/lib.embed-widget build`'
      );
    }
    cpSync(source, resolve(options.dir ?? resolve(__dirname, 'dist'), 'embed'), {
      recursive: true,
    });
  },
});

// The dev server has no built output to copy, so it bundles the current widget source per request.
const serveEmbedWidget = (): Plugin => ({
  name: 'serve-embed-widget',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/embed/v1/widget.js', async (_req, res, next) => {
      try {
        const [bundle] = [
          await build({ root: EMBED_WIDGET_DIR, logLevel: 'warn', build: { write: false } }),
        ].flat();
        const code = 'output' in bundle ? bundle.output[0].code : '';
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.end(code);
      } catch (error) {
        next(error);
      }
    });
  },
});

export default defineConfig(({ mode }) => {
  // Development aliases for all libraries to use source files directly
  // (ADS-895: shared with the other two apps via vite.shared.config.ts so
  // adding a new lib.* only requires editing it in one place). This also
  // picks up lib.audit-logs, lib.moderation, and lib.support-tickets, which
  // this app's hand-rolled list had drifted out of sync on.
  const libraryAliases = getLibraryAliases(__dirname, mode);

  return {
    plugins: [
      publishEmbedWidget(),
      serveEmbedWidget(),
      react({
        babel: {
          plugins: [['babel-plugin-react-compiler', { compilationMode: 'annotation' }]],
        },
      }),
      ...skipNodeModules(vanillaExtractPlugin()),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'favicon-16.png', 'favicon-32.png', 'apple-touch-icon.png'],
        manifest: {
          id: '/?source=pwa',
          name: "Adopt Don't Shop",
          short_name: 'AdoptDS',
          description: 'Find your next companion through ethical pet adoption.',
          start_url: '/?source=pwa',
          scope: '/',
          lang: 'en-GB',
          dir: 'ltr',
          theme_color: '#E11D48',
          background_color: '#ffffff',
          display: 'standalone',
          orientation: 'any',
          categories: ['lifestyle', 'social'],
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          navigateFallback: '/index.html',
          // Let Cloudflare Access's /cdn-cgi/ sign-in callbacks reach the network.
          navigateFallbackDenylist: PWA_NAVIGATE_FALLBACK_DENYLIST,
          // Skip caching real-time + auth-bearing endpoints; runtime cache only
          // for read-mostly listing endpoints and CDN-served imagery.
          runtimeCaching: [
            {
              urlPattern: ({ url }: { url: URL }) =>
                /\/api\/v1\/pets(?:\/|\?|$)/.test(url.pathname),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'pets-list',
                networkTimeoutSeconds: 3,
                expiration: { maxEntries: 100, maxAgeSeconds: 60 * 5 },
              },
            },
            {
              urlPattern: ({ request }: { request: Request }) => request.destination === 'image',
              handler: 'CacheFirst',
              options: {
                cacheName: 'images',
                expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 },
              },
            },
          ],
          globPatterns: ['**/*.{js,css,html,svg,png,ico,webp}'],
          // The widget is for other sites, served from its own revalidating URL: not part of the app shell.
          globIgnores: ['embed/**'],
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
    envDir: resolve(__dirname, '../..'), // Load .env from monorepo root
    cacheDir: '/tmp/.vite-app-client',
    resolve: {
      alias: {
        '@': resolve(__dirname, './src'),
        ...libraryAliases,
      },
      dedupe: ['react', 'react-dom'],
    },
    optimizeDeps: {
      exclude: [
        '@testing-library/dom',
        '@testing-library/react',
        '@testing-library/user-event',
        '@testing-library/jest-dom',
      ],
      // Include library source files in dependency optimization for HMR
      entries: [
        './src/**/!(*.test|*.spec).{ts,tsx}',
        '../../packages/lib.*/src/**/!(*.test|*.spec).{ts,tsx}',
      ],
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      watch: {
        usePolling: true,
        interval: 1000,
        // Keep node_modules/.git out of the walk. Chokidar's `ignored` REPLACES
        // its defaults rather than extending them, so these have to be listed
        // explicitly — under usePolling, walking the workspace's ~50
        // node_modules trees exhausts the container's memory (ENOMEM on
        // scandir). The aliased lib.* sources are still watched: they're in the
        // module graph, which is what Vite actually tracks for HMR.
        ignored: ['**/node_modules/**', '**/.git/**', '**/dist/**'],
      },
      hmr: {
        overlay: true,
      },
      proxy: getDevProxy(process.env),
    },
    build: {
      outDir: 'dist',
      // ADS-1327: matches the manualChunks comments below, which already
      // target keeping the entry chunk under 500 KB — this just makes Vite
      // warn (build output, not a failure) if a chunk grows past that.
      // pnpm check:bundle-size (scripts/check-bundle-size.mjs) is the actual
      // CI-agnostic budget gate.
      chunkSizeWarningLimit: 500,
      // ADS-447 / ADS-461: hidden source maps so Sentry can resolve stack traces
      // without exposing them publicly. CI uploads the maps to Sentry then the
      // .map files are stripped from the deployed artifact.
      sourcemap: 'hidden',
      rollupOptions: {
        output: {
          // ADS-475 / ADS-669: split heavy vendor deps into stable chunks for
          // cacheability and to keep the initial entry chunk under 500 KB.
          // Vite 8 / rolldown rejects the legacy object form — `manualChunks`
          // must be a function.
          manualChunks(id) {
            // Split heavy first-party libs so they load alongside the routes
            // that need them rather than landing in the main entry chunk.
            if (id.includes('lib.legal')) {
              return 'legal-lib';
            }
            if (id.includes('lib.dev-tools')) {
              return 'dev-tools-lib';
            }
            // lib.chat is eagerly imported via ChatProvider for connection
            // state, but the bulk of its surface is chat-page UI. Splitting
            // it into a separate chunk keeps the main entry under 500 KB —
            // the browser fetches both chunks in parallel.
            if (id.includes('lib.chat')) {
              return 'chat-lib';
            }
            if (id.includes('lib.notifications')) {
              return 'notifications-lib';
            }
            if (!id.includes('node_modules')) {
              return undefined;
            }
            if (id.includes('@sentry/')) {
              return 'sentry';
            }
            if (id.includes('@tanstack/react-query')) {
              return 'query-vendor';
            }
            if (id.includes('react-router')) {
              return 'router-vendor';
            }
            if (id.includes('lucide-react')) {
              return 'icons-vendor';
            }
            if (id.includes('/socket.io')) {
              return 'socket-vendor';
            }
            if (id.includes('zod')) {
              return 'zod-vendor';
            }
            if (id.includes('react-dom') || /\/react\//.test(id)) {
              return 'react-vendor';
            }
            return undefined;
          },
        },
      },
    },
  };
});
