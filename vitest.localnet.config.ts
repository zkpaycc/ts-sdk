import { defineConfig } from 'vitest/config';
import base from './vitest.config.js';

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    globalSetup: './packages/chains/test/sui/global-setup.ts',
    maxWorkers: 4,
    include: ['**/*.localnet.test.ts'],
    hookTimeout: 120_000,
  },
});
