import { AddressError, FAMILY_CODES } from '@zkpay/core';
import { isValidAssetTerm } from '@zkpay/core/adapter-internal';
import { bytesToUtf8Strict, utf8ToBytes } from '@zkpay/core/bytes';
import { readUint64 } from '../little-endian.js';
import { SUI_ADDRESS_LENGTH, normalizeSuiAddress } from './address.js';

export const SUI_NATIVE_COIN_TYPE = '0x2::sui::SUI';
const SUI_COIN_STRUCT = `${normalizeSuiAddress('0x2')}::coin::Coin`;
const COIN_GENERIC = /^([^<]+)<(.+)>$/;

/** Expands package addresses inside a Sui coin type (including nested generics) to 66-char form. */
export function normalizeSuiCoinType(raw: string): string {
  const compact = raw.trim().replace(/\s*([<>,])\s*/g, '$1');
  return compact.replace(
    /(^|[<,])(?:0x)?([0-9a-fA-F]{1,64})(?=::)/g,
    (_match, separator: string, hex: string) => `${separator}${normalizeSuiAddress(`0x${hex}`)}`,
  );
}

/** Extracts the normalized coin type `T` when `objectType` is `0x2::coin::Coin<T>`. */
export function extractSuiCoinType(objectType: string): string | null {
  const match = COIN_GENERIC.exec(objectType.trim());
  if (match === null) return null;
  const outer = match[1];
  const inner = match[2];
  if (outer === undefined || inner === undefined) return null;
  if (normalizeSuiCoinType(outer) !== SUI_COIN_STRUCT) return null;
  return normalizeSuiCoinType(inner);
}

/** Reads the `u64` balance from the BCS bytes of a `0x2::coin::Coin<T>` (32-byte ID + 8-byte LE balance). */
export function decodeSuiCoinBalanceBcs(bcs: Uint8Array): bigint {
  if (bcs.length < SUI_ADDRESS_LENGTH + 8) {
    throw new RangeError(
      `Coin BCS must be at least ${String(SUI_ADDRESS_LENGTH + 8)} bytes (got ${String(bcs.length)})`,
    );
  }
  return readUint64(bcs, SUI_ADDRESS_LENGTH);
}

export function encodeSuiCoinType(coinType: string): Uint8Array {
  const term = utf8ToBytes(coinType);
  if (!isValidAssetTerm(FAMILY_CODES.sui, term)) {
    throw new AddressError(
      'ADDRESS_SHAPE',
      'A coin type looks like 0x<64 hex digits>::module::NAME, in small letters',
    );
  }
  return term;
}

export function decodeSuiAssetCoinType(term: Uint8Array | null | undefined): string {
  if (term === null || term === undefined) return SUI_NATIVE_COIN_TYPE;
  const coinType = bytesToUtf8Strict(term);
  if (coinType === null) throw new RangeError('A Sui asset term is the coin type as UTF-8 text');
  return coinType;
}
