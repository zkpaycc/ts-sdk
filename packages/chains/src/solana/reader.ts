import { base64 } from '@scure/base';
import { assertOptions } from '@zkpay/core/adapter-internal';
import { createJsonRpcClient, type JsonRpcClient, type RpcClientOptions } from '../rpc-client.js';
import type { SolanaAccountInfo, SolanaReader } from '../types.js';
import { decodeSolanaTokenAccount } from './token-account.js';

/** Highest Solana transaction format supported on RPC reads (legacy, v0 ALTs, and SIMD-0385 v1). */
export const SOLANA_MAX_SUPPORTED_TRANSACTION_VERSION = 1 as const;

export interface SolanaRpcReaderOptions extends RpcClientOptions {
  /** The network can still drop a `confirmed` block. */
  readonly commitment?: 'confirmed' | 'finalized';
  /** Without it, nothing checks which cluster an endpoint serves. */
  readonly genesisHash?: string;
}

export type FetchSolanaReader = SolanaReader & JsonRpcClient;

export interface RpcAccount {
  readonly lamports: number;
  readonly owner: string;
  readonly executable: boolean;
  readonly data: readonly [data: string, encoding: string];
}

/** CAIP-2 names a cluster by the first 32 characters of its genesis hash. */
function toNetworkId(genesisHash: string): string {
  return `solana:${genesisHash.slice(0, 32)}`;
}

export function toAccountInfo({ lamports, owner, executable, data }: RpcAccount): SolanaAccountInfo {
  return { lamports: BigInt(lamports), owner, executable, data: base64.decode(data[0]) };
}

export function createSolanaRpcReader(
  endpoint: string | readonly string[],
  readerOptions: SolanaRpcReaderOptions = {},
): FetchSolanaReader {
  assertOptions('createSolanaRpcReader', readerOptions, {
    timeoutMs: true,
    fetch: true,
    commitment: true,
    genesisHash: true,
  });
  const { genesisHash, commitment = 'confirmed', ...options } = readerOptions;
  const { request } = createJsonRpcClient(endpoint, {
    ...options,
    network:
      genesisHash === undefined
        ? undefined
        : {
            expected: toNetworkId(genesisHash),
            method: 'getGenesisHash',
            toNetwork: (hash) => toNetworkId(String(hash)),
          },
  });

  async function readValue<T>(
    method: string,
    address: string,
    config: Readonly<Record<string, unknown>> = {},
  ): Promise<T> {
    const answer = await request({ method, params: [address, { commitment, ...config }] });
    return (answer as { readonly value: T }).value;
  }

  async function getAccountInfo(address: string): Promise<SolanaAccountInfo | null> {
    const account = await readValue<RpcAccount | null>('getAccountInfo', address, {
      encoding: 'base64',
    });
    return account === null ? null : toAccountInfo(account);
  }

  return {
    request,
    getAccountInfo,

    async getGenesisHash() {
      return (await request({ method: 'getGenesisHash' })) as string;
    },

    async getBalance(address) {
      return BigInt(await readValue<number>('getBalance', address));
    },

    async getTokenAccountBalance(address) {
      const account = await getAccountInfo(address);
      return account && (decodeSolanaTokenAccount(account)?.amount ?? null);
    },

    async getSignaturesForAddress(address, { limit } = {}) {
      const config = { commitment, ...(limit === undefined ? {} : { limit }) };
      const entries = await request({ method: 'getSignaturesForAddress', params: [address, config] });
      return (entries as readonly { readonly signature: string }[]).map((entry) => entry.signature);
    },
  };
}
