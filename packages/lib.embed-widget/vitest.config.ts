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
      // Starter floor. Ratchet it upward once the lib has tests:
      // node scripts/ratchet-coverage.mjs --package packages/lib.embed-widget
      thresholds: {
        statements: 95,
        branches: 90,
        functions: 99,
        lines: 95,
      },
    },
  },
});
