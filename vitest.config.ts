import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

interface PackageJson {
  readonly exports: Readonly<Record<string, string | { readonly default: string }>>;
}

/** The packages import each other's sources in tests, so that no test runs against an old build. */
const sources = ['core', 'registry', 'chains', 'sdk', 'checkout'].flatMap((name) => {
  const folder = path.join(import.meta.dirname, 'packages', name);
  const { exports } = JSON.parse(
    readFileSync(path.join(folder, 'package.json'), 'utf8'),
  ) as PackageJson;
  return Object.entries(exports).flatMap(([subpath, target]) => {
    const file = typeof target === 'string' ? target : target.default;
    if (!file.startsWith('./dist/')) return [];
    return [
      {
        find: new RegExp(`^@zkpay/${name}${subpath.slice(1)}$`),
        replacement: path.join(folder, file.replace('./dist/', 'src/').replace(/\.js$/, '.ts')),
      },
    ];
  });
});

export default defineConfig({
  resolve: { alias: sources },
  test: {
    include: [
      '**/src/**/*.test.ts',
      '**/test/vectors/**/*.test.ts',
      'tools/**/*.test.ts',
    ],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
});
