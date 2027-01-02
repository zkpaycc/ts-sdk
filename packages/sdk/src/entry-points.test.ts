import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SOURCES = import.meta.dirname;
const CHAIN_LIBRARIES = ['viem', '@solana/kit', '@mysten/sui'];
const CHAIN_NAME_RE = /(?:^|[^a-z])(evm|eip155|solana|sui)(?:[^a-z]|$)/i;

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

function exportedSymbolsOf(entryFile: string): readonly string[] {
  const filePath = path.join(SOURCES, entryFile);
  const program = ts.createProgram([filePath], {
    target: ts.ScriptTarget.ES2024,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    skipLibCheck: true,
    noEmit: true,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(filePath);
  if (source === undefined) throw new Error(`Missing source file ${filePath}`);
  const moduleSymbol = checker.getSymbolAtLocation(source);
  if (moduleSymbol === undefined) return [];
  return checker.getExportsOfModule(moduleSymbol).map((symbol) => symbol.getName());
}

describe('an entry point', () => {
  it.each(['index.ts', 'mint.ts', 'webhooks.ts', 'testing.ts'])(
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
      'packages/chains/src/index.ts',
      'packages/chains/src/evm/index.ts',
      'packages/chains/src/solana/index.ts',
      'packages/chains/src/sui/index.ts',
      'src/api/client',
      'src/rpc-client',
    ];

    expect(findAny(await listInputs('webhooks.ts'), unwanted)).toEqual([]);
  });

  it.each(['index.ts', 'mint.ts', 'webhooks.ts', 'testing.ts'])(
    'exports only chain-agnostic symbol names from %s',
    (entry) => {
      const exports = exportedSymbolsOf(entry);
      expect(exports.length).toBeGreaterThan(0);
      expect(exports.filter((name) => CHAIN_NAME_RE.test(name))).toEqual([]);
    },
  );
});

describe('the sources', () => {
  const files = globSync('**/*.ts', { cwd: SOURCES }).filter((file) => !file.endsWith('.test.ts'));

  it('never write to the console', () => {
    expect(files.length).toBeGreaterThan(20);
    expect(
      files.filter((file) => /\bconsole\./.test(readFileSync(path.join(SOURCES, file), 'utf8'))),
    ).toEqual([]);
  });

  it('never load a module by a computed name, because a bundler leaves that one out', () => {
    expect(
      files.filter((file) =>
        /\bimport\((?!\s*'[^']*',?\s*\))/.test(readFileSync(path.join(SOURCES, file), 'utf8')),
      ),
    ).toEqual([]);
  });
});
