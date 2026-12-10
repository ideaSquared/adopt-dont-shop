import { defineLibConfig } from '../../vitest.shared.config';

export default defineLibConfig({
  test: {
    setupFiles: ['./src/test-utils/setup-tests.ts'],
    coverage: {
      exclude: [
        'src/**/*.d.ts',
        'src/**/*.test.ts',
        'src/**/*.spec.ts',
        'src/test-utils/**',
        'src/index.ts',
      ],
      // Ratcheted by: node scripts/ratchet-coverage.mjs --package packages/lib.embed-widget
      thresholds: {
        statements: 96,
        branches: 92,
        functions: 99,
        lines: 96,
      },
    },
  },
});
