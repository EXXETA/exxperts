import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['../../no-live-keys.ts', './test/setup-home.ts'],
    testTimeout: 30000, // 30 seconds for API calls
  }
});