import { describe, expect, it } from 'vitest';
import {
  findPackageManifestProblems,
  findRootManifestProblems,
  type Manifest,
} from './manifest.ts';

const LIBRARY: Manifest = {
  name: '@zkpay/example',
  type: 'module',
  license: 'Apache-2.0',
  sideEffects: false,
  engines: { node: '>=26' },
  repository: { url: 'git+https://github.com/zkpaycc/ts-sdk.git' },
  exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
  dependencies: { '@noble/hashes': '^2.5.1', '@zkpay/core': 'workspace:^' },
  peerDependencies: { viem: '^2.58.14' },
  peerDependenciesMeta: { viem: { optional: true } },
};

describe('findPackageManifestProblems', () => {
  it('accepts a library that follows the rules', () => {
    expect(findPackageManifestProblems(LIBRARY)).toEqual([]);
  });

  it('accepts a library that names the files with side effects', () => {
    const manifest = { ...LIBRARY, sideEffects: ['./dist/browser.js'] };
    expect(findPackageManifestProblems(manifest)).toEqual([]);
  });

  it.each<[Partial<Manifest>, string]>([
    [{ type: 'commonjs' }, '"type" has to be "module"'],
    [{ license: 'ISC' }, '"license" has to be "Apache-2.0"'],
    [{ engines: { node: '>=22' } }, '"engines.node" has to be ">=26"'],
    [{ main: './dist/index.js' }, '"main" is for CommonJS, use "exports"'],
    [{ devDependencies: { ethers: '6.0.0' } }, 'use viem instead of ethers'],
    [{ sideEffects: true }, '"sideEffects" has to be false or a list of files'],
    [{ sideEffects: undefined }, '"sideEffects" has to be false or a list of files'],
    [
      { repository: { url: 'https://github.com/zkpaycc/ts-sdk.git' } },
      '"repository.url" has to be "git+https://github.com/zkpaycc/ts-sdk.git"',
    ],
    [{ exports: undefined }, '"exports" is missing'],
    [{ exports: { '.': { require: './dist/index.js' } } }, '"exports" offers CommonJS'],
    [{ exports: { '.': { types: './dist/index.d.cts' } } }, '"exports" offers CommonJS'],
    [{ dependencies: { '@noble/hashes': '2.5.1' } }, '@noble/hashes needs a range with ^'],
    [{ dependencies: { viem: '^2.58.14' } }, 'viem has to be an optional peer dependency'],
    [{ peerDependencies: { viem: '2.58.14' } }, 'viem needs a range with ^'],
    [{ peerDependenciesMeta: {} }, 'viem has to be an optional peer dependency'],
  ])('refuses %o', (change, problem) => {
    expect(findPackageManifestProblems({ ...LIBRARY, ...change })).toEqual([
      `@zkpay/example: ${problem}`,
    ]);
  });

  it('lets the recovery program bring its chain libraries', () => {
    const program = { ...LIBRARY, name: 'zkpay-recover', dependencies: { viem: '2.58.14' } };
    expect(findPackageManifestProblems(program)).toEqual([]);
  });
});

describe('findRootManifestProblems', () => {
  const findProblems = (range: string) =>
    findRootManifestProblems({ ...LIBRARY, name: 'root', devDependencies: { tool: range } });

  it.each(['1.2.3', 'npm:other-tool@1.2.3', 'workspace:*'])('accepts "%s"', (range) => {
    expect(findProblems(range)).toEqual([]);
  });

  it.each(['^1.2.3', '~1.2.3', '*', 'latest', '>=1', 'npm:other-tool@^1.2.3'])(
    'refuses "%s"',
    (range) => {
      expect(findProblems(range)).toEqual(['root: pin the exact version of tool']);
    },
  );
});
