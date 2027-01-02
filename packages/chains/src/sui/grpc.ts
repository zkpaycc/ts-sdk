import type { SuiGrpcClientOptions } from '@mysten/sui/grpc';
import { TransportError } from '@zkpay/core';
import type { SuiReader } from '../types.js';
import { normalizeSuiAddress } from './address.js';
import { createGraphqlClient } from './graphql.js';
import { listCoins, readBalance } from './grpc-coins.js';
import { createSuiGrpcNode, type SuiGrpcNode } from './grpc-node.js';
import { readObject } from './grpc-objects.js';
import { readPublishTransaction } from './grpc-publish.js';

const DEFAULT_TIMEOUT_MS = 12_000;

export interface SuiGrpcReaderOptions {
  readonly network?: SuiGrpcClientOptions['network'];
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
  /** A Sui GraphQL URL, for old transactions that full nodes prune. It need not be trusted. */
  readonly historyUrl?: string;
}

export interface SuiGrpcReader extends SuiReader {
  readonly call: SuiGrpcNode['call'];
}

export function createSuiGrpcReader(
  endpoints: string | readonly string[],
  {
    network = 'mainnet',
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetch: customFetch,
    historyUrl,
  }: SuiGrpcReaderOptions = {},
): SuiGrpcReader {
  const urls = typeof endpoints === 'string' ? [endpoints] : endpoints;
  if (urls.length === 0) {
    throw new RangeError('At least one Sui gRPC endpoint URL is required');
  }
  const nodes = urls.map((url) =>
    createSuiGrpcNode(url, {
      network,
      timeoutMs,
      ...(customFetch === undefined ? {} : { fetch: customFetch }),
    }),
  );
  const [primary] = nodes;
  if (primary === undefined) {
    throw new RangeError('At least one Sui gRPC endpoint URL is required');
  }
  const failover: SuiGrpcNode = {
    origin: primary.origin,
    async call(ask) {
      let lastError: unknown;
      for (const node of nodes) {
        try {
          return await node.call(ask);
        } catch (err: unknown) {
          if (!(err instanceof TransportError)) throw err;
          lastError = err;
        }
      }
      throw lastError;
    },
  };
  const history =
    historyUrl === undefined
      ? undefined
      : createGraphqlClient(historyUrl, {
          timeoutMs,
          ...(customFetch === undefined ? {} : { fetch: customFetch }),
        });
  return {
    call: failover.call,
    chainIdentifier: () =>
      failover.call(async (client) => (await client.getChainIdentifier()).chainIdentifier),
    getObject: async (id) => readObject(failover, normalizeSuiAddress(id)),
    getPublishTransaction: async (id) =>
      readPublishTransaction(failover, history, normalizeSuiAddress(id)),
    listCoins: async (owner, coinType) => listCoins(failover, normalizeSuiAddress(owner), coinType),
    getBalance: async (owner, coinType) =>
      readBalance(failover, normalizeSuiAddress(owner), coinType),
  };
}
