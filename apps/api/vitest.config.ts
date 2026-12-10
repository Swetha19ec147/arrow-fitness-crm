import { defineConfig } from 'vitest/config';

/** Unit tests: fast, need nothing running. The integration tests have their own config (vitest.integration.config.ts). */
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
  },
});
