import type { SolanaAccountInfo, SolanaReader } from '@zkpay/core';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from './constants.js';

export interface SolanaRpcReaderOptions {
  readonly fetch?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
  readonly commitment?: 'processed' | 'confirmed' | 'finalized';
}

interface JsonRpcResponse<T> {
  readonly jsonrpc?: string;
  readonly id?: number;
  readonly result?: T;
  readonly error?: { readonly code: number; readonly message: string };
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
  const endpoints = typeof urls === 'string' ? [urls] : [...urls];
  if (endpoints.length === 0) {
    throw new RangeError('At least one Solana RPC URL is required');
  }
  const fetchFn = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const commitment = options.commitment ?? 'confirmed';
  let requestId = 1;

  async function rpcCall<T>(method: string, params: readonly unknown[]): Promise<T> {
    let lastError: unknown;
    const id = requestId;
    requestId += 1;

    for (const url of endpoints) {
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, timeoutMs);
      try {
        const response = await fetchFn(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Solana RPC HTTP ${String(response.status)} from ${url}`);
        }
        const json = (await response.json()) as JsonRpcResponse<T>;
        if (json.error !== undefined) {
          throw new Error(`Solana RPC error ${String(json.error.code)}: ${json.error.message}`);
        }
        if (!('result' in json)) {
          throw new Error(`Solana RPC response missing result from ${url}`);
        }
        return json.result;
      } catch (err) {
        lastError = err;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError instanceof Error ? lastError : new Error('All Solana RPC endpoints failed');
  }

  return {
    async getGenesisHash(): Promise<string> {
      return await rpcCall<string>('getGenesisHash', []);
    },

    async getAccountInfo(address: string): Promise<SolanaAccountInfo | null> {
      const result = await rpcCall<{ readonly value: RpcAccountValue | null }>(
        'getAccountInfo',
        [address, { encoding: 'base64', commitment }],
      );
      return parseAccountInfo(result.value);
    },

    async getBalance(address: string): Promise<bigint> {
      const result = await rpcCall<{ readonly value: number | string }>('getBalance', [
        address,
        { commitment },
      ]);
      return BigInt(result.value);
    },

    async getTokenAccountBalance(ata: string): Promise<bigint | null> {
      const info = await this.getAccountInfo(ata);
      if (info === null) {
        return null;
      }
      if (info.owner !== TOKEN_PROGRAM_ID && info.owner !== TOKEN_2022_PROGRAM_ID) {
        return null;
      }
      if (info.data.length < 165 || info.data[108] === 0) {
        return null;
      }
      const view = new DataView(info.data.buffer, info.data.byteOffset + 64, 8);
      return view.getBigUint64(0, true);
    },

    async getSignaturesForAddress(
      address: string,
      opts?: { readonly limit?: number },
    ): Promise<readonly string[]> {
      const cfg: Record<string, unknown> = { commitment };
      if (opts?.limit !== undefined) {
        cfg['limit'] = opts.limit;
      }
      const entries = await rpcCall<readonly RpcSignatureEntry[]>('getSignaturesForAddress', [
        address,
        cfg,
      ]);
      return entries.map((e) => e.signature);
    },
  };
}
