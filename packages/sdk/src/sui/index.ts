import { FAMILY_CODES, type FamilyAdapter, type SuiReader } from '@zkpay/core';
import { bytesToHex } from '@zkpay/core/bytes';
import { formatSuiAddress, normalizeSuiAddress, parseSuiAddress } from './address.js';
import { checkAnchor, deploymentConstants } from './anchor.js';
import { readBalances } from './balances.js';
import { encodeSuiCoinType } from './coin-type.js';
import { deriveDeposit } from './deposit.js';
import { checkDestination } from './destination.js';
import { toPaymentRequest } from './payment-request.js';
import { createSuiGraphqlReader } from './reader.js';

export type { SuiObjectMetadata } from './anchor.js';
export { SUI_NATIVE_COIN_TYPE, decodeSuiAssetCoinType } from './coin-type.js';
export { pickSuiSweepCoins } from './coins.js';
export { deriveSuiDepositRaw } from './deposit.js';
export type { SuiGraphqlOptions } from './graphql.js';
export { patchMoveModuleSelfAddress } from './move-module.js';
export { chainIdentifierToNetworkRef } from './network.js';
export { schemeConstants, type SuiSchemeConstants } from './scheme.js';
export { createSuiGraphqlReader, formatSuiAddress, normalizeSuiAddress, parseSuiAddress };

export const suiAdapter: FamilyAdapter<'sui', SuiReader> = {
  family: 'sui',
  code: FAMILY_CODES.sui,
  schemes: [1],
  tokenStandards: { 'sui-coin': 'coin' },
  parseAddress: parseSuiAddress,
  formatAddress: (bytes) => formatSuiAddress(bytes),
  encodeToken: (coinType) => encodeSuiCoinType(coinType),
  deploymentConstants,
  /** Each network has a package and a Registry of its own, so only a reader can confirm them. */
  checkAnchor: (id, { reader } = {}) => checkAnchor(id, reader),
  // eslint-disable-next-line @typescript-eslint/require-await -- a wrong anchor has to reject
  deriveDeposit: async (id, anchor) => deriveDeposit(id, anchor),
  paymentRequest: toPaymentRequest,
  readBalances,
  checkDestination: (destination, _network, reader) => checkDestination(destination, reader),
  /** Sui never drops a checkpoint, so every answer is final. */
  createReader: (endpoint, { network } = {}) =>
    createSuiGraphqlReader(
      endpoint,
      network === undefined ? {} : { chainIdentifier: bytesToHex(network) },
    ),
};
