import { SdkConfigError, type ReaderFinality } from '@zkpay/core';
import { assertOptions } from '@zkpay/core/adapter-internal';
import { hexToBytes, toPrefixedHex } from '@zkpay/core/bytes';
import { createJsonRpcClient, type JsonRpcClient } from '../rpc-client.js';
import type { Eip155Call, Eip155Reader } from '../types.js';

export interface Eip155ReaderOptions {
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
  /** The reader refuses every endpoint that serves another chain. */
  readonly chainId?: bigint;
  /** Without it, the newest block counts too, which the network can still drop. */
  readonly finality?: ReaderFinality;
}

export type FetchEip155Reader = Eip155Reader & JsonRpcClient;

function toQuantity(value: bigint): string {
  return `0x${value.toString(16)}`;
}

function parseFinality(finality: ReaderFinality): { blockTag: string; depth: bigint } {
  if (finality === 'confirmed') return { blockTag: 'latest', depth: 0n };
  if (finality === 'safe' || finality === 'finalized') return { blockTag: finality, depth: 0n };
  const { depth } = finality;
  if (Number.isInteger(depth) && depth >= 0) return { blockTag: 'latest', depth: BigInt(depth) };
  throw new SdkConfigError(
    "finality must be 'confirmed', 'safe', 'finalized' or { depth } with a whole number",
  );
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
  readerOptions: Eip155ReaderOptions = {},
): FetchEip155Reader {
  assertOptions('createEip155Reader', readerOptions, {
    timeoutMs: true,
    fetch: true,
    chainId: true,
    finality: true,
  });
  const { chainId, finality = 'confirmed', ...options } = readerOptions;
  const { blockTag, depth } = parseFinality(finality);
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
