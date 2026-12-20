import { defineConfig } from 'tsdown';

export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
    },
    format: ['esm'],
    dts: false,
    clean: true,
    sourcemap: true,
    target: 'node26',
    platform: 'neutral',
    fixedExtension: false,
  },
  {
    entry: {
      sweep: 'src/sweep.ts',
    },
    format: ['esm'],
    dts: false,
    clean: false,
    sourcemap: true,
    target: 'node26',
    platform: 'neutral',
    fixedExtension: false,
    deps: {
      neverBundle: ['./index.js'],
    },
  },
  {
    entry: {
      grpc: 'src/grpc.ts',
    },
    format: ['esm'],
    dts: false,
    clean: false,
    sourcemap: true,
    target: 'node26',
    platform: 'neutral',
    fixedExtension: false,
    deps: {
      neverBundle: ['./index.js'],
    },
  },
]);
