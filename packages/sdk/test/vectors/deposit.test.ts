import { decodeId, digest, type AnchorCheck, type AnyFamilyAdapter } from '@zkpay/core';
import { bytesToHex } from '@zkpay/core/bytes';
import { describe, expect, it } from 'vitest';
import { readVectorSuite } from '../../../../tools/spec-vectors.js';
import { eip155Adapter } from '../../src/evm/index.js';
import { solanaAdapter } from '../../src/solana/index.js';
import { suiAdapter } from '../../src/sui/index.js';
import { replaySolana, replaySui, type ChainRead } from './recorded-chain.js';

interface DepositVector {
  readonly name: string;
  readonly id: string;
  readonly digest: string;
  readonly destination: string;
  readonly anchorCheck: { readonly status: AnchorCheck['status']; readonly reason?: string };
  readonly chainRead?: ChainRead;
  readonly deposit: string | null;
  readonly extras?: Readonly<Record<string, string>>;
}

interface DepositVectors {
  readonly scheme: string;
  readonly cases: readonly DepositVector[];
}

interface Scheme {
  readonly adapter: AnyFamilyAdapter;
  readonly replay: (chainRead: ChainRead) => unknown;
  /** The names that the adapter gives to the recorded extras. */
  readonly extras: Readonly<Record<string, string>>;
}

const SCHEMES: ReadonlyMap<string, Scheme> = new Map([
  ['eip155/1', { adapter: eip155Adapter, replay: () => undefined, extras: {} }],
  [
    'solana/1',
    {
      adapter: solanaAdapter,
      replay: replaySolana,
      extras: { ata: 'depositAta', mint: 'mint', tokenProgram: 'tokenProgram' },
    },
  ],
  ['sui/1', { adapter: suiAdapter, replay: replaySui, extras: { registryId: 'registryId' } }],
]);

const files = [...readVectorSuite('deposit')].map(([file, content]) => {
  const { scheme, cases } = content as DepositVectors;
  return { file, scheme, cases };
});

it('has deposit vectors for every scheme', () => {
  expect(new Set(files.map(({ scheme }) => scheme))).toEqual(new Set(SCHEMES.keys()));
});

describe.each(files)('the deposit vectors of $file', ({ scheme, cases }) => {
  it.each(cases)('$name', async ({ anchorCheck, chainRead = {}, extras = {}, ...vector }) => {
    const { adapter, replay, extras: names } = SCHEMES.get(scheme) as Scheme;
    const id = decodeId(vector.id);
    const check = await adapter.checkAnchor(id, { reader: replay(chainRead) });
    const deposit =
      check.status === 'verified' ? await adapter.deriveDeposit(id, check.anchor) : undefined;

    expect({
      digest: `0x${bytesToHex(digest(id.payload))}`,
      destination: `0x${bytesToHex(id.fields.destination)}`,
      deposit: deposit?.address ?? null,
    }).toEqual({
      digest: vector.digest,
      destination: vector.destination,
      deposit: vector.deposit,
    });
    expect(check).toMatchObject(anchorCheck);
    for (const [name, value] of Object.entries(extras)) {
      expect(deposit?.extras[names[name] ?? name]).toBe(value);
    }
  });
});
