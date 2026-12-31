import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startJsonRpcServer, type JsonRpcServer } from '../../test/json-rpc-server.js';
import { GENESIS_HASH, PROGRAM_ID, SolanaCluster } from '../../test/solana/cluster.js';
import { MERCHANT } from '../../test/solana/payment.js';
import { solanaAdapter } from './index.js';
import { BPF_LOADER_UPGRADEABLE_ID } from './programs.js';
import { createSolanaRpcReader, type SolanaRpcReaderOptions } from './reader.js';
import { decodeSolanaPubkeyRaw } from './address.js';

const MAINNET = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';

describe('createSolanaRpcReader', () => {
  let cluster: SolanaCluster;

  beforeEach(async () => {
    cluster = await SolanaCluster.start();
  });
  afterEach(() => {
    cluster.close();
  });

  it('reads an account', async () => {
    await expect(createSolanaRpcReader(cluster.url).getAccountInfo(PROGRAM_ID)).resolves.toEqual({
      lamports: cluster.coinBalance(PROGRAM_ID),
      owner: BPF_LOADER_UPGRADEABLE_ID,
      executable: true,
      data: expect.any(Uint8Array) as Uint8Array,
    });
  });

  it('is null for an account that does not exist', async () => {
    const reader = createSolanaRpcReader(cluster.url);
    await expect(reader.getAccountInfo(MERCHANT)).resolves.toBeNull();
    await expect(reader.getTokenAccountBalance(MERCHANT)).resolves.toBeNull();
  });

  it('refuses an endpoint of another cluster before it reads', async () => {
    const reader = createSolanaRpcReader(cluster.url, { genesisHash: MAINNET });
    await expect(reader.getBalance(MERCHANT)).rejects.toMatchObject({
      code: 'WRONG_NETWORK',
      expected: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
      actual: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
    });
    expect(cluster.calls.map(({ method }) => method)).toEqual(['getGenesisHash']);
  });

  it.each([
    [undefined, 'confirmed'],
    ['confirmed', 'confirmed'],
    ['safe', 'finalized'],
    [{ depth: 32 }, 'finalized'],
    ['finalized', 'finalized'],
  ] as const)('reads for finality %j what is %s', async (finality, commitment) => {
    const reader = solanaAdapter.createReader(cluster.url, {
      network: decodeSolanaPubkeyRaw(GENESIS_HASH),
      ...(finality === undefined ? {} : { finality }),
    });
    await reader.getBalance(MERCHANT);
    await reader.getAccountInfo(MERCHANT);
    expect(cluster.calls.slice(1).map(({ params }) => params[1])).toEqual([
      { commitment },
      { commitment, encoding: 'base64' },
    ]);
  });
});

it('refuses an option that the reader does not have', () => {
  const options = { finality: 'finalized' } as SolanaRpcReaderOptions;

  expect(() => createSolanaRpcReader('https://rpc.example', options)).toThrow(
    'createSolanaRpcReader has no option "finality"',
  );
});

describe('the signatures of an address', () => {
  let server: JsonRpcServer;

  afterEach(() => {
    server.close();
  });

  it('are the newest ones up to the limit', async () => {
    server = await startJsonRpcServer(() => ({ result: [{ signature: 'b' }, { signature: 'a' }] }));
    const reader = createSolanaRpcReader(server.url);

    await expect(reader.getSignaturesForAddress(MERCHANT, { limit: 2 })).resolves.toEqual([
      'b',
      'a',
    ]);
    expect(server.calls).toEqual([
      {
        method: 'getSignaturesForAddress',
        params: [MERCHANT, { commitment: 'confirmed', limit: 2 }],
      },
    ]);
  });
});
