import type { SolanaAccountInfo, SolanaReader } from '@zkpay/core';
import { createJsonRpcClient, type RpcClientOptions } from '../rpc-client.js';
import { decodeSolanaTokenAccount } from './token-account.js';

export interface SolanaRpcReaderOptions extends RpcClientOptions {
  readonly commitment?: 'processed' | 'confirmed' | 'finalized';
}

interface RpcAccountValue {
  readonly lamports: number | string;
  readonly owner: string;
  readonly executable: boolean;
  readonly data: readonly [string, string];
}

interface RpcSignatureEntry {
  readonly signature: string;
}

function decodeBase64(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function parseAccountInfo(value: RpcAccountValue | null): SolanaAccountInfo | null {
  if (value === null) {
    return null;
  }
  const [b64] = value.data;
  return {
    lamports: BigInt(value.lamports),
    owner: value.owner,
    executable: value.executable,
    data: decodeBase64(b64),
  };
}

/**
 * Pure-JS failover Solana JSON-RPC reader over built-in `fetch` (`SDK-05`, `D-89`, `D-174`).
 * Never calls deprecated account-scan RPC methods.
 */
export function createSolanaRpcReader(
  urls: string | readonly string[],
  options: SolanaRpcReaderOptions = {},
): SolanaReader {
  const rpc = createJsonRpcClient(urls, { timeoutMs: 10_000, ...options });
  const commitment = options.commitment ?? 'confirmed';

  return {
    async getGenesisHash(): Promise<string> {
      return (await rpc.call('getGenesisHash', [])) as string;
    },

    async getAccountInfo(address: string): Promise<SolanaAccountInfo | null> {
      const result = (await rpc.call('getAccountInfo', [
        address,
        { encoding: 'base64', commitment },
      ])) as { readonly value: RpcAccountValue | null };
      return parseAccountInfo(result.value);
    },

    async getBalance(address: string): Promise<bigint> {
      const result = (await rpc.call('getBalance', [address, { commitment }])) as {
        readonly value: number | string;
      };
      return BigInt(result.value);
    },

    async getTokenAccountBalance(ata: string): Promise<bigint | null> {
      const info = await this.getAccountInfo(ata);
      return info === null ? null : (decodeSolanaTokenAccount(info)?.amount ?? null);
    },

    async getSignaturesForAddress(
      address: string,
      opts?: { readonly limit?: number },
    ): Promise<readonly string[]> {
      const cfg: Record<string, unknown> = { commitment };
      if (opts?.limit !== undefined) {
        cfg['limit'] = opts.limit;
      }
      const entries = (await rpc.call('getSignaturesForAddress', [
        address,
        cfg,
      ])) as readonly RpcSignatureEntry[];
      return entries.map((e) => e.signature);
    },
  };
}
