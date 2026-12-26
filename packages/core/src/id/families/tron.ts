import { sha256 } from '@noble/hashes/sha2.js';
import { createBase58check } from '@scure/base';
import { concatBytes, decodeMinimalUint, isValidMinimalNonZeroUint } from '../../bytes.js';
import { chainNumberRules } from './chain-number.js';
import { fieldRule, nonZeroOfLength, ofLength, type FamilyRules } from './rules.js';

const ADDRESS_PREFIX = 0x41;
/** Marks the number of a TRC-10 token. A TRC-20 token is its contract address without a mark. */
const TRC10_MARK = 0x10;

const base58check = createBase58check(sha256);
const isTrc20 = nonZeroOfLength(20);

function isTrc10(asset: Uint8Array): boolean {
  return asset[0] === TRC10_MARK && isValidMinimalNonZeroUint(asset.subarray(1), 1, 8);
}

function tokenToCaip19(asset: Uint8Array): string {
  if (isTrc10(asset)) return `trc10:${String(decodeMinimalUint(asset.subarray(1)))}`;
  return `trc20:${base58check.encode(concatBytes([Uint8Array.of(ADDRESS_PREFIX), asset]))}`;
}

export const tron: FamilyRules = {
  ...chainNumberRules('tron'),
  schemes: {
    1: {
      anchor: fieldRule(
        'F-tron-2',
        'ID_ANCHOR',
        'tron/1 anchor must be 20 bytes in VM form, without the 0x41 prefix',
        ofLength(20),
      ),
      destination: fieldRule(
        'F-tron-3',
        'ID_DESTINATION',
        'tron/1 destination must be a non-zero 20-byte VM address',
        nonZeroOfLength(20),
      ),
      asset: fieldRule(
        'F-tron-4',
        'ID_TERM_VALUE',
        'tron/1 asset term must be a non-zero 20-byte TRC-20 address or 0x10 + 1..8 byte minimal TRC-10 ID',
        (asset) => isTrc20(asset) || isTrc10(asset),
      ),
    },
  },
  slip44: 195,
  tokenToCaip19,
};
