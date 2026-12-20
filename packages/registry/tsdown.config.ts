import { defineConfig } from 'tsdown';

export default defineConfig([
  {
    entry: {
      'index': 'src/index.ts',
      'public-rpcs': 'src/public-rpcs.ts',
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
      'cli': 'src/cli.ts',
    },
    format: ['esm'],
    dts: false,
    clean: false,
    sourcemap: true,
    target: 'node26',
    platform: 'node',
    fixedExtension: false,
  },
]);
