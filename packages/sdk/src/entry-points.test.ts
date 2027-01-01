import path from 'node:path';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { globSync, readFileSync } from 'node:fs';

const SOURCES = import.meta.dirname;
const CHAIN_LIBRARIES = ['viem', '@solana/kit', '@mysten/sui'];

async function listInputs(entry: string): Promise<readonly string[]> {
  const { metafile } = await build({
    entryPoints: [path.join(SOURCES, entry)],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    external: ['node:*'],
    metafile: true,
    write: false,
  });
  return Object.keys(metafile.inputs);
}

function findAny(inputs: readonly string[], parts: readonly string[]): readonly string[] {
  return inputs.filter((file) => parts.some((part) => file.includes(part)));
}

describe('an entry point', () => {
  it.each([
    'index.ts',
    'mint.ts',
    'webhooks.ts',
    'evm/index.ts',
    'solana/index.ts',
    'sui/index.ts',
  ])(
    'needs no chain library: %s',
    async (entry) => {
      const libraries = CHAIN_LIBRARIES.map((name) => `node_modules/${name}/`);

      expect(findAny(await listInputs(entry), libraries)).toEqual([]);
    },
  );

  it('for minting does not bring the API client', async () => {
    expect(findAny(await listInputs('mint.ts'), ['src/api/client', 'src/client.ts'])).toEqual([]);
  });

  it('for webhooks brings no chain adapter and no HTTP client', async () => {
    const unwanted = [
      'src/evm/index.ts',
      'src/solana/index.ts',
      'src/sui/index.ts',
      'src/api/client',
      'src/rpc-client',
    ];

    expect(findAny(await listInputs('webhooks.ts'), unwanted)).toEqual([]);
  });
});

describe('the sources', () => {
  const files = globSync('**/*.ts', { cwd: SOURCES }).filter((file) => !file.endsWith('.test.ts'));

  it('never write to the console', () => {
    expect(files.length).toBeGreaterThan(50);
    expect(
      files.filter((file) => /\bconsole\./.test(readFileSync(path.join(SOURCES, file), 'utf8'))),
    ).toEqual([]);
  });

  it('never load a module by a computed name, because a bundler leaves that one out', () => {
    expect(
      files.filter((file) => /\bimport\((?!\s*'[^']*',?\s*\))/.test(readFileSync(path.join(SOURCES, file), 'utf8'))),
    ).toEqual([]);
  });
});
