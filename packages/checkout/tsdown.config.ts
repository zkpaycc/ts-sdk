import { defineConfig } from 'tsdown';

export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
      elements: 'src/elements.ts',
    },
    format: ['esm'],
    dts: false,
    clean: true,
    sourcemap: true,
    target: 'es2024',
    platform: 'browser',
    fixedExtension: false,
  },
  {
    entry: {
      browser: 'src/browser.ts',
    },
    format: ['esm'],
    dts: false,
    clean: false,
    minify: true,
    sourcemap: true,
    target: 'es2024',
    platform: 'browser',
    fixedExtension: false,
    deps: { alwaysBundle: [/.*/] },
  },
]);
