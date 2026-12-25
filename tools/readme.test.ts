import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRegistryClient, getSnapshot } from '@zkpay/registry';
import { resolveNetwork } from '@zkpay/sdk/mint';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const README = readFileSync(path.join(ROOT_DIR, 'packages/sdk/README.md'), 'utf8');

/** What the samples take from the shop around them. */
const SHOP = `
declare const savedPaymentIds: ReadonlySet<string>;
declare function shipOnce(paymentId: string): Promise<void>;
interface ExpressRequest { body: Uint8Array; headers: Record<string, string | string[] | undefined> }
interface ExpressResponse { sendStatus(status: number): void }
type ExpressHandler = (req: ExpressRequest, res: ExpressResponse) => Promise<void>;
declare const app: { post(path: string, parser: unknown, handler: ExpressHandler): void };
declare const express: { raw(options: { readonly type: string }): unknown };
`;

function findProblems(source: string): readonly string[] {
  const file = path.join(ROOT_DIR, 'packages/sdk/readme-samples.ts');
  const options: ts.CompilerOptions = {
    strict: true,
    exactOptionalPropertyTypes: true,
    noUncheckedIndexedAccess: true,
    noEmit: true,
    skipLibCheck: true,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2024,
    types: ['node'],
  };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  host.readFile = (name) => (name === file ? source : readFile(name));
  host.fileExists = (name) => name === file || fileExists(name);
  const program = ts.createProgram([file], options, host);
  return ts
    .getPreEmitDiagnostics(program)
    .map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, '\n'));
}

describe('the README of @zkpay/sdk', () => {
  const samples = [...README.matchAll(/^```ts\n(.*?)^```$/gms)].map(([, code]) => code);

  it('has samples that compile together in a strict project', () => {
    expect(samples.length).toBeGreaterThan(5);
    expect(findProblems([SHOP, ...samples].join('\n'))).toEqual([]);
  });

  it('lists every network with its destination, its assets and their decimals', () => {
    const registry = createRegistryClient(getSnapshot());
    const rows = [...README.matchAll(/^\| `([^`]+)` \| `(evm|solana|sui)` \| (.+) \|$/gm)];
    const listed = rows.map(([, network = '', destination, assets]) => ({
      caip2: resolveNetwork(registry, network).caip2,
      family: destination === 'evm' ? 'eip155' : destination,
      assets,
    }));

    const { networks, assets } = getSnapshot();
    const known = networks.map(({ caip2, family }) => ({
      caip2,
      family,
      assets: assets
        .filter(({ network }) => network === caip2)
        .map(({ symbol, decimals }) => `${symbol} ${String(decimals)}`)
        .join(', '),
    }));
    expect(listed).toHaveLength(known.length);
    expect(listed).toEqual(expect.arrayContaining(known));
  });
});
