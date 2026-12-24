import type { Eip155Reader, Eip155StateOverrideEntry } from '@zkpay/core';
import { createJsonRpcClient } from '../rpc-client.js';
import { bytesToHex, hexToBytes } from './crypto.js';

export interface FetchEip155Reader extends Eip155Reader {
  /** Cached per-reader-instance & chainId Multicall3 code availability lookup (`SDK-03`). */
  hasMulticall3(multicall3Address: string): Promise<boolean>;
  /** Reads `eth_chainId` (cached for the reader instance). */
  getChainId(): Promise<bigint>;
}

function toQuantityHex(value: bigint): string {
  return `0x${value.toString(16)}`;
}

/**
 * Pure `fetch` JSON-RPC reader for `eip155` (zero `viem` dependency in root entry, `D-174`).
 * Supports multi-URL failover and caches `eth_chainId` and Multicall3 `getCode` per reader instance
 * and chain ID for the reader's lifetime (`SDK-03`).
 */
export function createEip155Reader(
  endpoint: string | readonly string[],
  opts?: { readonly timeoutMs?: number },
): FetchEip155Reader {
  const rpc = createJsonRpcClient(endpoint, opts);

  let cachedChainId: bigint | undefined;
  const multicall3Cache = new Map<string, boolean>();

  async function getChainId(): Promise<bigint> {
    if (cachedChainId !== undefined) return cachedChainId;
    const hex = (await rpc.call('eth_chainId', [])) as string;
    cachedChainId = BigInt(hex);
    return cachedChainId;
  }

  async function getCode(address: string): Promise<Uint8Array> {
    const hex = (await rpc.call('eth_getCode', [address, 'latest'])) as string;
    return hexToBytes(hex);
  }

  return {
    getChainId,

    async getBalance(address: string): Promise<bigint> {
      const hex = (await rpc.call('eth_getBalance', [address, 'latest'])) as string;
      return BigInt(hex);
    },

    getCode,

    async call(params: {
      readonly to: string;
      readonly data: Uint8Array;
      readonly stateOverride?: Readonly<Record<string, Eip155StateOverrideEntry>>;
    }): Promise<Uint8Array> {
      const txObj: Record<string, string> = {
        to: params.to,
        data: bytesToHex(params.data),
      };
      const rpcParams: unknown[] = [txObj, 'latest'];
      if (params.stateOverride !== undefined) {
        const serializedOverride: Record<string, Record<string, string>> = {};
        for (const [addr, entry] of Object.entries(params.stateOverride)) {
          const item: Record<string, string> = {};
          if (entry.balance !== undefined) item['balance'] = toQuantityHex(entry.balance);
          if (entry.code !== undefined) item['code'] = bytesToHex(entry.code);
          serializedOverride[addr] = item;
        }
        rpcParams.push(serializedOverride);
      }
      const hex = (await rpc.call('eth_call', rpcParams)) as string;
      return hexToBytes(hex);
    },

    async hasMulticall3(multicall3Address: string): Promise<boolean> {
      const chainId = await getChainId();
      const cacheKey = `${chainId.toString(10)}:${multicall3Address.toLowerCase()}`;
      const hit = multicall3Cache.get(cacheKey);
      if (hit !== undefined) return hit;
      const code = await getCode(multicall3Address);
      const present = code.length > 0;
      multicall3Cache.set(cacheKey, present);
      return present;
    },
  };
}
