import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    mint: 'src/mint.ts',
    webhooks: 'src/webhooks.ts',
    testing: 'src/testing.ts',
    openapi: 'src/openapi.ts',
  },
  format: ['esm'],
  dts: false,
  clean: true,
  sourcemap: true,
  target: 'node26',
  platform: 'neutral',
  fixedExtension: false,
});
