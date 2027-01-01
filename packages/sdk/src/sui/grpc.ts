import type { SuiGrpcClientOptions } from '@mysten/sui/grpc';
import type { SuiReader } from '@zkpay/core';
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
  /** A Sui GraphQL URL, for old transactions that full nodes prune. It need not be trusted. */
  readonly historyUrl?: string;
}

export interface SuiGrpcReader extends SuiReader {
  readonly call: SuiGrpcNode['call'];
}

export function createSuiGrpcReader(
  baseUrl: string,
  { network = 'mainnet', timeoutMs = DEFAULT_TIMEOUT_MS, historyUrl }: SuiGrpcReaderOptions = {},
): SuiGrpcReader {
  const node = createSuiGrpcNode(baseUrl, { network, timeoutMs });
  const history =
    historyUrl === undefined ? undefined : createGraphqlClient(historyUrl, { timeoutMs });
  return {
    call: node.call,
    chainIdentifier: () =>
      node.call(async (client) => (await client.getChainIdentifier()).chainIdentifier),
    getObject: async (id) => readObject(node, normalizeSuiAddress(id)),
    getPublishTransaction: async (id) =>
      readPublishTransaction(node, history, normalizeSuiAddress(id)),
    listCoins: async (owner, coinType) => listCoins(node, normalizeSuiAddress(owner), coinType),
    getBalance: async (owner, coinType) => readBalance(node, normalizeSuiAddress(owner), coinType),
  };
}
