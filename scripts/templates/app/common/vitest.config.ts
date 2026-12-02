import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { defineConfig } from 'vitest/config';

import { getLibraryAliases, veCssMock } from '../../vite.shared.config';

export default defineConfig({
  plugins: [react(), veCssMock],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/setup-tests.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      // json-summary is read by scripts/lib/coverage-delta-core.mjs for the PR coverage comment.
      reporter: ['text', 'json', 'html', 'json-summary'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.d.ts', 'src/main.tsx', 'src/**/*.test.{ts,tsx}'],
    },
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
      '@adopt-dont-shop/lib.components/theme': `${__dirname}/../../packages/lib.components/src/theme.ts`,
      ...getLibraryAliases(__dirname, 'development'),
    },
  },
});
