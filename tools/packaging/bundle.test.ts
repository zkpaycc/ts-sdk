import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findUndeclaredImports } from './bundle.ts';

const MANIFEST = {
  name: '@zkpay/chains',
  dependencies: { '@noble/hashes': '^2.5.1' },
  exports: {
    './evm': { types: './dist/evm/index.d.ts', default: './dist/evm/index.js' },
    './evm/sweep': { types: './dist/evm/sweep.d.ts', default: './dist/evm/sweep.js' },
  },
};

describe('findUndeclaredImports', () => {
  let sdkDir: string;

  const write = (files: Readonly<Record<string, string>>): void => {
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(sdkDir, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
  };

  beforeEach(() => {
    sdkDir = mkdtempSync(path.join(tmpdir(), 'zkpay-bundle-'));
    write({
      'package.json': JSON.stringify(MANIFEST),
      'dist/evm/index.d.ts': '',
      'dist/evm/sweep.d.ts': '',
    });
  });

  afterEach(() => {
    rmSync(sdkDir, { recursive: true, force: true });
  });

  it('accepts a dependency everywhere and a chain library behind a sweep export', () => {
    write({
      'dist/evm/index.js': 'import "../shared.js";',
      'dist/evm/index.d.ts': "export type { Shared } from '../shared.js';",
      'dist/evm/sweep.js': 'import "../shared.js";\nimport "viem";',
      'dist/evm/sweep.d.ts': "import type { Address } from 'viem';",
      'dist/shared.js': 'import "@noble/hashes/sha2.js";',
      'dist/shared.d.ts': "import type { Hash } from '@noble/hashes/utils.js';",
    });
    expect(findUndeclaredImports(sdkDir)).toEqual([]);
  });

  it.each([
    ['a static import', 'import { a } from "viem"; console.log(a);', 'viem'],
    ['a subpath import', 'export { base } from "viem/chains";', 'viem/chains'],
    ['a side-effect import', 'import "viem";', 'viem'],
    ['a dynamic import', 'await import(/* @vite-ignore */ "viem");', 'viem'],
    ['a minified dynamic import', 'await import(`viem`);', 'viem'],
    ['a Node builtin', 'import "node:fs";', 'node:fs'],
  ])('refuses %s in a file that an adapter shares', (_, code, specifier) => {
    write({
      'dist/evm/index.js': 'import "../shared.js";',
      'dist/evm/sweep.js': '',
      'dist/shared.js': code,
    });
    expect(findUndeclaredImports(sdkDir)).toEqual([
      `@zkpay/chains: "./evm" loads ${specifier}, which is not a dependency`,
    ]);
  });

  it.each([
    ['a type import', "import type { Address } from 'viem';"],
    ['an import over several lines', "import {\n  type Address,\n} from 'viem';"],
    ['a type passed on', "export type { Address } from 'viem';"],
    ['an inline type', "export declare const a: import('viem').Address;"],
  ])('refuses %s in the declarations that an adapter shares', (_, declarations) => {
    write({
      'dist/evm/index.js': '',
      'dist/evm/index.d.ts': "export * from '../shared.js';",
      'dist/evm/sweep.js': '',
      'dist/shared.d.ts': `export * from './evm/index.js';\n${declarations}`,
    });
    expect(findUndeclaredImports(sdkDir)).toEqual([
      '@zkpay/chains: "./evm" loads viem, which is not a dependency',
    ]);
  });

  it('refuses an adapter that loads its own sweep file', () => {
    write({ 'dist/evm/index.js': 'import "./sweep.js";', 'dist/evm/sweep.js': 'import "viem";' });
    expect(findUndeclaredImports(sdkDir)).toEqual([
      '@zkpay/chains: "./evm" loads viem, which is not a dependency',
    ]);
  });

  it('refuses a sweep export that loads the library of another chain', () => {
    write({ 'dist/evm/index.js': '', 'dist/evm/sweep.js': 'import "viem";\nimport "@solana/kit";' });
    expect(findUndeclaredImports(sdkDir)).toEqual([
      '@zkpay/chains: "./evm/sweep" loads @solana/kit, which is not a dependency',
    ]);
  });

  it('refuses a chain library even on ./evm/sweep for @zkpay/sdk', () => {
    write({
      'package.json': JSON.stringify({ ...MANIFEST, name: '@zkpay/sdk' }),
      'dist/evm/index.js': '',
      'dist/evm/sweep.js': 'import "viem";',
    });
    expect(findUndeclaredImports(sdkDir)).toEqual([
      '@zkpay/sdk: "./evm/sweep" loads viem, which is not a dependency',
    ]);
  });

  it('names an export that is not built', () => {
    expect(findUndeclaredImports(sdkDir)).toEqual([
      '@zkpay/chains: "./evm" is not built',
      '@zkpay/chains: "./evm/sweep" is not built',
    ]);
  });
});
