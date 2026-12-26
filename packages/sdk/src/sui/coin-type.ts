import { AddressError, FAMILY_CODES } from '@zkpay/core';
import { isValidAssetTerm } from '@zkpay/core/adapter-internal';
import { bytesToUtf8Strict, utf8ToBytes } from '@zkpay/core/bytes';

export const SUI_NATIVE_COIN_TYPE = '0x2::sui::SUI';

/** Writes the asset term of a coin. The addresses in its type have to be in full. */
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

/** A payment id leaves the asset term out for SUI, and an `AssetRef` has `null` in its place. */
export function decodeSuiAssetCoinType(term: Uint8Array | null | undefined): string {
  if (term === null || term === undefined) return SUI_NATIVE_COIN_TYPE;
  const coinType = bytesToUtf8Strict(term);
  if (coinType === null) throw new RangeError('A Sui asset term is the coin type as UTF-8 text');
  return coinType;
}
