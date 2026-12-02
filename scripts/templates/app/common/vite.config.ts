import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { defineConfig } from 'vite';

import { getDevProxy, getLibraryAliases, skipNodeModules } from '../../vite.shared.config';

// getLibraryAliases points every lib.* at its src/ in development so libs hot-reload without a
// build; getDevProxy sends /api, /health, /socket.io, ... to the gateway (or to staging under
// `pnpm dev:web:staging`). Both live in vite.shared.config.ts so every app stays in step.
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...skipNodeModules(vanillaExtractPlugin())],
  envDir: resolve(__dirname, '../..'),
  cacheDir: '/tmp/.vite-{{APP_NAME}}',
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
      ...getLibraryAliases(__dirname, mode),
    },
    dedupe: ['react', 'react-dom'],
  },
  server: {
    host: true,
    port: 3000,
    proxy: getDevProxy(process.env),
  },
}));
