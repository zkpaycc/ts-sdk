import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    'index': 'src/index.ts',
    'sweep': 'src/sweep.ts',
    'grpc': 'src/grpc.ts',
  },
  format: ['esm'],
  dts: false,
  clean: true,
  sourcemap: true,
  target: 'node26',
  platform: 'neutral',
  fixedExtension: false,
});
