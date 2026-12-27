import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: { __VERSION__: JSON.stringify('0.0.0-test') },
  test: {
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // types.ts has no code. The CLI is tested as a separate process by scripts/smoke.mjs.
      exclude: ['src/types.ts', 'src/cli.ts'],
      reporter: ['text', 'json-summary', 'lcov'],
      thresholds: { statements: 95, branches: 95, functions: 95, lines: 95 },
    },
  },
});
