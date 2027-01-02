import {
  FAMILY_CODES,
  type AssetMetadata,
  type AssetRef,
  type FamilyAdapter,
  type ListedDeployment,
} from '@zkpay/core';
import { bytesToHex } from '@zkpay/core/bytes';
import { isSuiGraphqlUrl } from '@zkpay/registry/public-rpcs';
import type { SuiReader } from '../types.js';
import { formatSuiAddress, normalizeSuiAddress, parseSuiAddress } from './address.js';
import { checkAnchor, deploymentConstants } from './anchor.js';
import { readBalances } from './balances.js';
import {
  SUI_NATIVE_COIN_TYPE,
  decodeSuiAssetCoinType,
  decodeSuiCoinBalanceBcs,
  encodeSuiCoinType,
  extractSuiCoinType,
  normalizeSuiCoinType,
} from './coin-type.js';
import {
  MAX_SUI_REGISTRY_INDEX,
  deriveDeposit,
  deriveSuiDepositRaw,
  deriveSuiRegistryId,
  deriveSuiRegistryIdRaw,
  findSuiRegistryIndex,
  parseSuiRegistryBcs,
  parseSuiRootBcs,
  type ParsedSuiRegistry,
  type ParsedSuiRoot,
} from './deposit.js';
import { checkDestination } from './destination.js';
import {
  parseSuiFeesCollectedEvent,
  parseSuiSweptEvent,
  readSweptTotal,
  type ParsedSuiFeesCollectedEvent,
  type ParsedSuiSweptEvent,
  type SuiRawEvent,
} from './events.js';
import { subtractSuiPartyCoinDeltas, type SuiBalanceChange } from './party.js';
import { toPaymentRequest } from './payment-request.js';
import { createSuiGraphqlReader } from './reader.js';

export type {
  SuiBalanceBreakdown,
  SuiCoinMetadata,
  SuiCoinObject,
  SuiObjectInfo,
  SuiReader,
} from '../types.js';
export type { SuiObjectMetadata } from './anchor.js';
export {
  SUI_NATIVE_COIN_TYPE,
  decodeSuiAssetCoinType,
  decodeSuiCoinBalanceBcs,
  extractSuiCoinType,
  normalizeSuiCoinType,
};
export {
  MAX_SUI_REGISTRY_INDEX,
  deriveSuiDepositRaw,
  deriveSuiRegistryId,
  deriveSuiRegistryIdRaw,
  findSuiRegistryIndex,
  parseSuiRegistryBcs,
  parseSuiRootBcs,
  type ParsedSuiRegistry,
  type ParsedSuiRoot,
};
export {
  parseSuiFeesCollectedEvent,
  parseSuiSweptEvent,
  readSweptTotal,
  subtractSuiPartyCoinDeltas,
  type ParsedSuiFeesCollectedEvent,
  type ParsedSuiSweptEvent,
  type SuiBalanceChange,
  type SuiRawEvent,
};
export type { SuiGraphqlOptions } from './graphql.js';
export { chainIdentifierToNetworkRef } from './network.js';
export { schemeConstants, type SuiSchemeConstants } from './scheme.js';
export { createSuiGraphqlReader, formatSuiAddress, normalizeSuiAddress, parseSuiAddress };

function matchesDeployment(anchor: Uint8Array, deployment: ListedDeployment): boolean {
  const normalizedAnchor = formatSuiAddress(anchor);
  if (deployment.registries?.some((reg) => normalizeSuiAddress(reg) === normalizedAnchor)) {
    return true;
  }
  if (normalizeSuiAddress(deployment.anchor) === normalizedAnchor) {
    return true;
  }
  if (deployment.rootId !== undefined) {
    return (
      findSuiRegistryIndex(parseSuiAddress(deployment.rootId), anchor, MAX_SUI_REGISTRY_INDEX) !==
      undefined
    );
  }
  return false;
}

async function inspectAsset(asset: AssetRef, reader: SuiReader): Promise<AssetMetadata | null> {
  if (asset.raw === null) {
    return { caip19: asset.caip19, standard: 'native', decimals: 9 };
  }
  if (reader.getCoinMetadata === undefined) return null;
  try {
    const metadata = await reader.getCoinMetadata(decodeSuiAssetCoinType(asset.raw));
    if (metadata === null) return null;
    return {
      caip19: asset.caip19,
      standard: 'sui-coin',
      decimals: metadata.decimals,
      ...(metadata.symbol === undefined ? {} : { symbol: metadata.symbol }),
      ...(metadata.name === undefined ? {} : { name: metadata.name }),
    };
  } catch {
    return null;
  }
}

export const suiAdapter: FamilyAdapter<'sui', SuiReader> = {
  family: 'sui',
  code: FAMILY_CODES.sui,
  schemes: [1],
  tokenStandards: { 'sui-coin': 'coin' },
  nativeDecimals: 9,
  addressCaseSensitive: false,
  parseAddress: parseSuiAddress,
  formatAddress: (bytes) => formatSuiAddress(bytes),
  parseAnchor: parseSuiAddress,
  formatAnchor: (bytes) => formatSuiAddress(bytes),
  encodeToken: (coinType) => encodeSuiCoinType(coinType),
  formatToken: (bytes) => decodeSuiAssetCoinType(bytes),
  deploymentConstants,
  matchesDeployment,
  checkAnchor: (id, { reader } = {}) => checkAnchor(id, reader),
  // eslint-disable-next-line @typescript-eslint/require-await -- a wrong anchor has to reject
  deriveDeposit: async (id, anchor) => deriveDeposit(id, anchor),
  paymentRequest: toPaymentRequest,
  readBalances,
  checkDestination: (destination, _network, reader) => checkDestination(destination, reader),
  inspectAsset,
  /** Sui never drops a checkpoint, so there is no `finality` to choose. */
  createReader: (endpoint, { network, timeoutMs, fetch } = {}) => {
    const urls = typeof endpoint === 'string' ? [endpoint] : endpoint;
    const graphql = urls.filter(isSuiGraphqlUrl);
    const chosen = graphql.length > 0 ? graphql : urls;
    return createSuiGraphqlReader(chosen, {
      ...(network === undefined ? {} : { chainIdentifier: bytesToHex(network) }),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      ...(fetch === undefined ? {} : { fetch }),
    });
  },
};
