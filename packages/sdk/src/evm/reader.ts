import type { Eip155Call, Eip155Reader } from '@zkpay/core';
import { hexToBytes, toPrefixedHex } from '@zkpay/core/bytes';
import { createJsonRpcClient, type JsonRpcClient } from '../rpc-client.js';

export interface Eip155ReaderOptions {
  readonly timeoutMs?: number;
  /** Without it, nothing checks which chain an endpoint serves. */
  readonly chainId?: bigint;
  /** The network can still drop a `latest` block. */
  readonly blockTag?: 'latest' | 'safe' | 'finalized';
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

export function createEip155Reader(
  endpoint: string | readonly string[],
  { chainId, blockTag = 'latest', ...options }: Eip155ReaderOptions = {},
): FetchEip155Reader {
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

  async function read(method: string, params: readonly unknown[]): Promise<string> {
    return (await request({ method, params })) as string;
  }

  return {
    request,

    async getBalance(address) {
      return BigInt(await read('eth_getBalance', [address, blockTag]));
    },

    async getCode(address) {
      return hexToBytes(await read('eth_getCode', [address, blockTag]));
    },

    async call({ to, data, gas, stateOverride }) {
      const call = {
        to,
        data: toPrefixedHex(data),
        ...(gas === undefined ? {} : { gas: toQuantity(gas) }),
      };
      const override = stateOverride === undefined ? [] : [encodeStateOverride(stateOverride)];
      return hexToBytes(await read('eth_call', [call, blockTag, ...override]));
    },
  };
}
