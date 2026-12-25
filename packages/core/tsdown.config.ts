import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    'index': 'src/index.ts',
    'adapter-internal': 'src/adapter-internal.ts',
    'bytes': 'src/bytes.ts',
    'testing': 'src/testing.ts',
  },
  format: ['esm'],
  dts: false,
  clean: true,
  sourcemap: true,
  target: 'node26',
  platform: 'neutral',
  fixedExtension: false,
});
