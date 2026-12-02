import react from '@vitejs/plugin-react';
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
      exclude: ['src/**/*.d.ts', 'src/main.tsx', 'src/**/*.test.{ts,tsx}', 'src/test-utils/**'],
      // Measured 2026-12-02 (92 / 87 / 86.9 / 93), buffered for CI variance. Ratchet upward only.
      thresholds: {
        statements: 90,
        branches: 85,
        functions: 84,
        lines: 91,
      },
    },
  },
  resolve: {
    alias: {
      '@adopt-dont-shop/lib.components/theme': `${__dirname}/../../packages/lib.components/src/theme.ts`,
      ...getLibraryAliases(__dirname, 'development'),
    },
  },
});
