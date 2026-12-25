import { base64 } from '@scure/base';
import type { SolanaAccountInfo, SolanaReader } from '@zkpay/core';
import { createJsonRpcClient, type JsonRpcClient, type RpcClientOptions } from '../rpc-client.js';
import { decodeSolanaTokenAccount } from './token-account.js';

export interface SolanaRpcReaderOptions extends RpcClientOptions {
  /** The newest block that counts. The network can still drop a `confirmed` one. */
  readonly commitment?: 'confirmed' | 'finalized';
  /** The reader refuses every endpoint that serves another cluster. */
  readonly genesisHash?: string;
}

export type FetchSolanaReader = SolanaReader & JsonRpcClient;

interface RpcAccount {
  readonly lamports: number;
  readonly owner: string;
  readonly executable: boolean;
  readonly data: readonly [data: string, encoding: string];
}

/** CAIP-2 names a cluster by the first 32 characters of its genesis hash. */
function toNetworkId(genesisHash: string): string {
  return `solana:${genesisHash.slice(0, 32)}`;
}

function toAccountInfo({ lamports, owner, executable, data }: RpcAccount): SolanaAccountInfo {
  return { lamports: BigInt(lamports), owner, executable, data: base64.decode(data[0]) };
}

/** Reads over `fetch`, without a chain library. Several URLs are asked in turn until one answers. */
export function createSolanaRpcReader(
  endpoint: string | readonly string[],
  { genesisHash, commitment = 'confirmed', ...options }: SolanaRpcReaderOptions = {},
): FetchSolanaReader {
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

    /** `null` when there is no such token account. */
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
