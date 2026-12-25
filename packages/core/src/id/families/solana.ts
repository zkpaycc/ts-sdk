import { base58 } from '@scure/base';
import { fieldRule, nonZeroOfLength, ofLength, type FamilyRules } from './rules.js';

const CAIP2_REFERENCE_LENGTH = 32;
const TOKEN_PROGRAM_BYTES: ReadonlySet<number | undefined> = new Set([0x00, 0x01]);
const isMint = nonZeroOfLength(32);

export const solana: FamilyRules = {
  networkRef: fieldRule(
    'F-solana-1',
    'ID_NETWORK',
    'solana network ref must be the 32-byte genesis hash',
    ofLength(32),
  ),
  schemes: {
    1: {
      anchor: fieldRule(
        'F-solana-2',
        'ID_ANCHOR',
        'solana/1 anchor must be the 32-byte program ID',
        ofLength(32),
      ),
      destination: fieldRule(
        'F-solana-3',
        'ID_DESTINATION',
        'solana/1 destination must be a non-zero 32-byte owner pubkey',
        nonZeroOfLength(32),
      ),
      asset: fieldRule(
        'F-solana-4',
        'ID_TERM_VALUE',
        'solana/1 asset term must be 33 bytes: 0x00 (SPL Token) or 0x01 (Token-2022) + non-zero 32-byte mint',
        (asset) => TOKEN_PROGRAM_BYTES.has(asset[0]) && isMint(asset.subarray(1)),
      ),
    },
  },
  slip44: 501,
  toCaip2: (networkRef) =>
    `solana:${base58.encode(networkRef).slice(0, CAIP2_REFERENCE_LENGTH)}`,
  /** The id holds only a part of the genesis hash. */
  fromCaip2: () => undefined,
  tokenToCaip19: (asset) => `token:${base58.encode(asset.subarray(1))}`,
};
