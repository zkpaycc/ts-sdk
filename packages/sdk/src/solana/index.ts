import {
  FAMILY_CODES,
  type FamilyAdapter,
  type ReaderOptions,
  type SolanaReader,
} from '@zkpay/core';
import { formatSolanaAddress, parseSolanaAddress } from './address.js';
import { checkAnchor, deploymentConstants } from './anchor.js';
import { encodeSolanaAssetTerm } from './asset-term.js';
import { readBalances } from './balances.js';
import { deriveDeposit } from './deposit.js';
import { checkDestination } from './destination.js';
import { buildSolanaPaymentRequest } from './payment-request.js';
import {
  SOLANA_MAX_SUPPORTED_TRANSACTION_VERSION,
  createSolanaRpcReader,
  type SolanaRpcReaderOptions,
} from './reader.js';

export { computeFee as computeSolanaFee } from '../fee.js';
export { decodeSolanaPubkeyRaw } from './address.js';
export {
  decodeSolanaAssetTerm,
  encodeSolanaAssetTerm,
  type DecodedSolanaAssetTerm,
  type SolanaTokenProgramKind,
} from './asset-term.js';
export {
  parseSolanaLogLines,
  parseSolanaLogsByCall,
  type DecodedPayoutDeferredLog,
  type DecodedSolanaLog,
  type DecodedSweptLog,
  type SolanaDeferReason,
  type SolanaFeeTo,
} from './logs.js';
export type { SolanaPaymentRequestOptions } from './payment-request.js';
export {
  deriveSolanaAta,
  deriveSolanaDepositPda,
  findProgramAddressSync,
  type DerivedSolanaAddress,
} from './pda.js';
export { computeSolanaProgramHash } from './program-check.js';
export * from './programs.js';
export type { FetchSolanaReader } from './reader.js';
export { computeFreshDestinationMinimum } from './rent.js';
export { schemeConstants, type SolanaSchemeConstants } from './scheme.js';
export { decodeSolanaTokenAccount, type SolanaTokenAccount } from './token-account.js';
export { readSolanaTokenStandard, type SolanaTokenStandard } from './token-standard.js';
export {
  SOLANA_MAX_SUPPORTED_TRANSACTION_VERSION,
  buildSolanaPaymentRequest,
  createSolanaRpcReader,
  formatSolanaAddress,
  parseSolanaAddress,
  type SolanaRpcReaderOptions,
};

function toReaderOptions({ network, finality }: ReaderOptions): SolanaRpcReaderOptions {
  return {
    commitment: finality === 'finalized' ? 'finalized' : 'confirmed',
    ...(network === undefined ? {} : { genesisHash: formatSolanaAddress(network) }),
  };
}

export const solanaAdapter: FamilyAdapter<'solana', SolanaReader> = {
  family: 'solana',
  code: FAMILY_CODES.solana,
  schemes: [1],
  tokenStandards: { spl: 'token', 'token-2022': 'token' },
  parseAddress: parseSolanaAddress,
  formatAddress: (bytes) => formatSolanaAddress(bytes),
  encodeToken: (mint, standard) =>
    encodeSolanaAssetTerm(standard === 'token-2022' ? 'token-2022' : 'token', mint),
  deploymentConstants,
  checkAnchor: (id, { reader } = {}) => checkAnchor(id, reader),
  // eslint-disable-next-line @typescript-eslint/require-await -- a wrong anchor has to reject
  deriveDeposit: async (id, anchor) => deriveDeposit(id, anchor),
  paymentRequest: (id, deposit) => buildSolanaPaymentRequest(id, deposit),
  readBalances,
  checkDestination: (destination, _network, reader) => checkDestination(destination, reader),
  createReader: (endpoint, options = {}) =>
    createSolanaRpcReader(endpoint, toReaderOptions(options)),
};
