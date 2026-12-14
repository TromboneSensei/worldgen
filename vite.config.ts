import { defineConfig } from 'vitest/config';
import { swPrecachePlugin } from './scripts/sw-plugin.ts';

export default defineConfig({
  base: './',
  plugins: [swPrecachePlugin()],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    testTimeout: 120000,
    hookTimeout: 120000,
    pool: 'forks',
  },
});
