import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { defineConfig } from 'vite';

import {
  getDevProxy,
  getLibraryAliases,
  getOpsProxy,
  skipNodeModules,
} from '../../vite.shared.config';

// Run locally, this app talks to the backend only through this dev server: /api to the gateway
// (for signing in) and /ops/v1 to the ops service (for the recipes). On staging it is also built
// as the app-dev image (the simulator, staging only) and the edge gateway proxies the same paths.
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...skipNodeModules(vanillaExtractPlugin())],
  envDir: resolve(__dirname, '../..'),
  cacheDir: '/tmp/.vite-app-dev',
  resolve: {
    alias: getLibraryAliases(__dirname, mode),
    dedupe: ['react', 'react-dom'],
  },
  server: {
    host: '127.0.0.1',
    port: 3003,
    strictPort: true,
    proxy: { ...getDevProxy(process.env), ...getOpsProxy(process.env) },
  },
}));
