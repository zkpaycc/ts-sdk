import { defineConfig } from 'vitest/config';
import base from './vitest.config.js';

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    globalSetup: './packages/sdk/test/sui/global-setup.ts',
    fileParallelism: false,
    include: ['**/*.localnet.test.ts'],
    hookTimeout: 120_000,
  },
});
