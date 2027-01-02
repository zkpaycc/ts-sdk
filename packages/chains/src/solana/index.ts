import {
  FAMILY_CODES,
  type AssetMetadata,
  type AssetRef,
  type FamilyAdapter,
  type ReaderOptions,
} from '@zkpay/core';
import type { SolanaReader } from '../types.js';
import { formatSolanaAddress, parseSolanaAddress } from './address.js';
import { checkAnchor, deploymentConstants } from './anchor.js';
import { decodeSolanaAssetTerm, encodeSolanaAssetTerm } from './asset-term.js';
import { readBalances } from './balances.js';
import { deriveDeposit } from './deposit.js';
import { checkDestination } from './destination.js';
import { buildSolanaPaymentRequest } from './payment-request.js';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from './programs.js';
import {
  SOLANA_MAX_SUPPORTED_TRANSACTION_VERSION,
  createSolanaRpcReader,
  type SolanaRpcReaderOptions,
} from './reader.js';

export type { SolanaAccountInfo, SolanaReader } from '../types.js';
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
  type DerivedSolanaAddress,
} from './pda.js';
export { computeSolanaProgramHash } from './program-check.js';
export * from './programs.js';
export type { FetchSolanaReader } from './reader.js';
export { readSweptTotal } from './receipt.js';
export { computeFreshDestinationMinimum, readSolanaRentExemption } from './rent.js';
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

const MINT_DECIMALS_OFFSET = 44;

function toReaderOptions({
  network,
  finality,
  timeoutMs,
  fetch,
}: ReaderOptions): SolanaRpcReaderOptions {
  return {
    commitment: finality === undefined || finality === 'confirmed' ? 'confirmed' : 'finalized',
    ...(network === undefined ? {} : { genesisHash: formatSolanaAddress(network) }),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(fetch === undefined ? {} : { fetch }),
  };
}

async function inspectAsset(asset: AssetRef, reader: SolanaReader): Promise<AssetMetadata | null> {
  if (asset.raw === null) {
    return { caip19: asset.caip19, standard: 'native', decimals: 9 };
  }
  try {
    const { mint } = decodeSolanaAssetTerm(asset.raw);
    const account = await reader.getAccountInfo(mint);
    if (account === null) return null;
    const decimals = account.data[MINT_DECIMALS_OFFSET];
    if (decimals === undefined) return null;
    if (account.owner === TOKEN_PROGRAM_ID) {
      return { caip19: asset.caip19, standard: 'spl', decimals };
    }
    if (account.owner === TOKEN_2022_PROGRAM_ID) {
      return { caip19: asset.caip19, standard: 'token-2022', decimals };
    }
    return null;
  } catch {
    return null;
  }
}

export const solanaAdapter: FamilyAdapter<'solana', SolanaReader> = {
  family: 'solana',
  code: FAMILY_CODES.solana,
  schemes: [1],
  tokenStandards: { spl: 'token', 'token-2022': 'token' },
  nativeDecimals: 9,
  addressCaseSensitive: true,
  parseAddress: parseSolanaAddress,
  formatAddress: (bytes) => formatSolanaAddress(bytes),
  parseAnchor: parseSolanaAddress,
  formatAnchor: (bytes) => formatSolanaAddress(bytes),
  encodeToken: (mint, standard) =>
    encodeSolanaAssetTerm(standard === 'token-2022' ? 'token-2022' : 'token', mint),
  formatToken: (bytes) => decodeSolanaAssetTerm(bytes).mint,
  deploymentConstants,
  matchesDeployment: (anchor, deployment) => formatSolanaAddress(anchor) === deployment.anchor,
  checkAnchor: (id, { reader } = {}) => checkAnchor(id, reader),
  // eslint-disable-next-line @typescript-eslint/require-await -- a wrong anchor has to reject
  deriveDeposit: async (id, anchor) => deriveDeposit(id, anchor),
  paymentRequest: (id, deposit) => buildSolanaPaymentRequest(id, deposit),
  readBalances,
  checkDestination: (destination, _network, reader) => checkDestination(destination, reader),
  inspectAsset,
  createReader: (endpoint, options = {}) =>
    createSolanaRpcReader(endpoint, toReaderOptions(options)),
};
