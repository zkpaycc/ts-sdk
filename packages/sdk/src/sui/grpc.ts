import type { SuiGrpcClientOptions } from '@mysten/sui/grpc';
import type { SuiReader } from '@zkpay/core';
import { normalizeSuiAddress } from './address.js';
import { createGraphqlClient } from './graphql.js';
import { listCoins, readBalance } from './grpc-coins.js';
import { createSuiGrpcNode, type SuiGrpcNode } from './grpc-node.js';
import { readObject, readPackage } from './grpc-objects.js';

const DEFAULT_TIMEOUT_MS = 12_000;

export interface SuiGrpcReaderOptions {
  readonly network?: SuiGrpcClientOptions['network'];
  readonly timeoutMs?: number;
  /**
   * Sui GraphQL URL that keeps old transactions. `getPackage` asks it for the transaction that
   * published the package when the gRPC endpoint cannot return it, for example because it pruned
   * it. The answer is checked against the digest from the gRPC endpoint, so this URL does not have
   * to be trusted.
   */
  readonly historyUrl?: string;
}

export interface SuiGrpcReader extends SuiReader {
  /**
   * Asks the client of `@mysten/sui` on the same node, for example to send a transaction. Throws
   * `RpcError` when the node refuses the request and `TransportError` when it does not answer.
   */
  readonly call: SuiGrpcNode['call'];
}

/** Reads from a Sui full node over gRPC, with `@mysten/sui`. */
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
    getPackage: async (id) => readPackage(node, history, normalizeSuiAddress(id)),
    listCoins: async (owner, coinType) => listCoins(node, normalizeSuiAddress(owner), coinType),
    getBalance: async (owner, coinType) => readBalance(node, normalizeSuiAddress(owner), coinType),
  };
}
