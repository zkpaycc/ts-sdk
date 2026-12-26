import { FAMILY_CODES, type SuiReader } from '@zkpay/core';
import { toPrefixedHex } from '@zkpay/core/bytes';
import { getPublicRpcs } from '@zkpay/registry/public-rpcs';
import { WrongNetworkError } from '@zkpay/sdk';
import type { AssetNetwork } from '@zkpay/sdk/mint';
import { chainIdentifierToNetworkRef, createSuiGraphqlReader, suiAdapter } from '@zkpay/sdk/sui';
import { createSuiGrpcReader } from '@zkpay/sdk/sui/grpc';
import { usageError } from '../../errors.js';
import { describeNetwork } from '../../network.js';
import { isSuiGraphqlUrl, suggestRpcs } from '../../rpc.js';
import type { Connection, Endpoints, Family } from '../family.js';
import { createSweeper } from './sweeper.js';

async function requireNetwork(
  reader: SuiReader,
  { caip2, networkRef }: AssetNetwork,
  { rpc }: Endpoints,
): Promise<void> {
  const ref = chainIdentifierToNetworkRef(await reader.chainIdentifier());
  if (toPrefixedHex(ref) !== networkRef) {
    const actual = describeNetwork(FAMILY_CODES.sui, ref);
    throw new WrongNetworkError(new URL(rpc).origin, caip2, actual);
  }
}

function connectToGraphql(network: AssetNetwork, endpoints: Endpoints): Connection {
  if (endpoints.historyRpc !== undefined) {
    throw usageError('--history-rpc needs a gRPC --rpc. A GraphQL one has the old transactions itself');
  }
  const reader = createSuiGraphqlReader(endpoints.rpc);
  const problem = 'On Sui, sweep needs a gRPC full node as --rpc, not a GraphQL URL.';
  return {
    reader,
    requireNetwork: () => requireNetwork(reader, network, endpoints),
    openSweeper: () =>
      Promise.reject(usageError([problem, ...suggestRpcs(network.caip2)].join('\n'))),
  };
}

/** The full node answers everything but the transaction that published the package, once it pruned it. */
function connectToGrpc(network: AssetNetwork, endpoints: Endpoints): Connection {
  const { caip2 } = network;
  const historyUrl = endpoints.historyRpc ?? getPublicRpcs(caip2).find(isSuiGraphqlUrl);
  const reader = createSuiGrpcReader(endpoints.rpc, {
    network: caip2.slice('sui:'.length),
    ...(historyUrl === undefined ? {} : { historyUrl }),
  });
  return {
    reader,
    requireNetwork: () => requireNetwork(reader, network, endpoints),
    openSweeper: (payment) => Promise.resolve(createSweeper(payment, reader)),
  };
}

export const sui: Family = {
  adapter: suiAdapter,
  noDeployReason:
    'A Sui payment belongs to one Registry object. Every new Registry gets another object id, so nobody can create the one of an existing payment again.',
  connect: (network, endpoints) =>
    isSuiGraphqlUrl(endpoints.rpc)
      ? connectToGraphql(network, endpoints)
      : connectToGrpc(network, endpoints),
};
