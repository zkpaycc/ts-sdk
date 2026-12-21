import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkWorkspacePackaging, validatePackageJson } from './check-packaging.ts';

describe('check-packaging', () => {
  it('passes on the real ts-sdk workspace', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    expect(checkWorkspacePackaging(repoRoot)).toEqual([]);
  });

  it('rejects a CJS require entry in exports', () => {
    const errors = validatePackageJson(
      {
        name: '@zkpay/core',
        type: 'module',
        license: 'Apache-2.0',
        sideEffects: false,
        engines: { node: '>=26' },
        exports: {
          '.': {
            import: './dist/index.js',
            require: './dist/index.cjs',
          },
        },
      },
      { isRoot: false, folderName: 'core' },
    );
    expect(errors.some((e) => e.includes('require'))).toBe(true);
    expect(errors.some((e) => e.includes('.cjs'))).toBe(true);
  });

  it('rejects viem inside @zkpay/sdk', () => {
    const errors = validatePackageJson(
      {
        name: '@zkpay/sdk',
        type: 'module',
        license: 'Apache-2.0',
        sideEffects: false,
        engines: { node: '>=26' },
        exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
        dependencies: {
          viem: '^2.58.14',
        },
      },
      { isRoot: false, folderName: 'sdk' },
    );
    expect(errors.some((e) => e.includes('viem'))).toBe(true);
  });

  it('rejects non-Apache-2.0 license and Node < 26 floor', () => {
    const errors = validatePackageJson(
      {
        name: '@zkpay/core',
        type: 'module',
        license: 'ISC',
        sideEffects: false,
        engines: { node: '>=22' },
        exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
      },
      { isRoot: false, folderName: 'core' },
    );
    expect(errors.some((e) => e.includes('Apache-2.0'))).toBe(true);
    expect(errors.some((e) => e.includes('>=26'))).toBe(true);
  });

  it('rejects heavy chain SDK placed in dependencies instead of optional peerDependencies', () => {
    const errors = validatePackageJson(
      {
        name: '@zkpay/family-evm',
        type: 'module',
        license: 'Apache-2.0',
        sideEffects: false,
        engines: { node: '>=26' },
        exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
        dependencies: {
          viem: '^2.58.14',
        },
      },
      { isRoot: false, folderName: 'family-evm' },
    );
    expect(errors.some((e) => e.includes('optional peerDependency'))).toBe(true);
  });

  it('rejects non-canonical repository.url for npm OIDC provenance', () => {
    const errors = validatePackageJson(
      {
        name: '@zkpay/sdk',
        type: 'module',
        license: 'Apache-2.0',
        sideEffects: false,
        engines: { node: '>=26' },
        repository: {
          type: 'git',
          url: 'https://github.com/zkpaycc/ts-sdk.git',
          directory: 'packages/sdk',
        },
        exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
      },
      { isRoot: false, folderName: 'sdk' },
    );
    expect(errors.some((e) => e.includes('git+https://github.com/zkpaycc/ts-sdk.git'))).toBe(true);
  });
});
