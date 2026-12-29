import type { Eip155Call, Eip155Reader } from '@zkpay/core';
import { hexToBytes, toPrefixedHex } from '@zkpay/core/bytes';
import { createJsonRpcClient, type JsonRpcClient } from '../rpc-client.js';

export interface Eip155ReaderOptions {
  readonly timeoutMs?: number;
  /** The reader refuses every endpoint that serves another chain. */
  readonly chainId?: bigint;
  /** The newest block that counts. The network can still drop a `latest` one. */
  readonly blockTag?: 'latest' | 'safe' | 'finalized';
  /** Number of confirmation blocks behind `latest` (takes precedence over `blockTag` when > 0). */
  readonly blockDepth?: number;
}

export type FetchEip155Reader = Eip155Reader & JsonRpcClient;

function toQuantity(value: bigint): string {
  return `0x${value.toString(16)}`;
}

function encodeStateOverride(override: NonNullable<Eip155Call['stateOverride']>): unknown {
  return Object.fromEntries(
    Object.entries(override).map(([address, { balance, code }]) => [
      address,
      {
        ...(balance === undefined ? {} : { balance: toQuantity(balance) }),
        ...(code === undefined ? {} : { code: toPrefixedHex(code) }),
      },
    ]),
  );
}

/** Reads over `fetch`, without a chain library. Several URLs are asked in turn until one answers. */
export function createEip155Reader(
  endpoint: string | readonly string[],
  { chainId, blockTag = 'latest', blockDepth, ...options }: Eip155ReaderOptions = {},
): FetchEip155Reader {
  if (blockDepth !== undefined && (!Number.isInteger(blockDepth) || blockDepth < 0)) {
    throw new RangeError(`Invalid blockDepth ${String(blockDepth)}; expected a non-negative integer`);
  }
  const depth = blockDepth !== undefined && blockDepth > 0 ? BigInt(blockDepth) : 0n;

  const { request } = createJsonRpcClient(endpoint, {
    ...options,
    network:
      chainId === undefined
        ? undefined
        : {
            expected: `eip155:${String(chainId)}`,
            method: 'eth_chainId',
            toNetwork: (id) => `eip155:${String(BigInt(id as string))}`,
          },
  });

  let inflightBlock: Promise<string> | undefined;

  async function read(method: string, params: readonly unknown[]): Promise<string> {
    return (await request({ method, params })) as string;
  }

  function resolveBlockTag(): Promise<string> {
    if (depth === 0n) return Promise.resolve(blockTag);
    if (inflightBlock !== undefined) return inflightBlock;
    inflightBlock = read('eth_blockNumber', [])
      .then((hex) => {
        const head = BigInt(hex);
        return toQuantity(head > depth ? head - depth : 0n);
      })
      .finally(() => {
        inflightBlock = undefined;
      });
    return inflightBlock;
  }

  return {
    request,

    async getBalance(address) {
      return BigInt(await read('eth_getBalance', [address, await resolveBlockTag()]));
    },

    async getCode(address) {
      return hexToBytes(await read('eth_getCode', [address, await resolveBlockTag()]));
    },

    async call({ to, data, gas, stateOverride }) {
      const call = {
        to,
        data: toPrefixedHex(data),
        ...(gas === undefined ? {} : { gas: toQuantity(gas) }),
      };
      const override = stateOverride === undefined ? [] : [encodeStateOverride(stateOverride)];
      return hexToBytes(await read('eth_call', [call, await resolveBlockTag(), ...override]));
    },
  };
}
