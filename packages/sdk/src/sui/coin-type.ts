import { bytesToUtf8Strict } from '@zkpay/core/bytes';

export const SUI_NATIVE_COIN_TYPE = '0x2::sui::SUI';

/** A payment id leaves the asset term out for SUI, and an `AssetRef` has `null` in its place. */
export function decodeSuiAssetCoinType(term: Uint8Array | null | undefined): string {
  if (term === null || term === undefined) return SUI_NATIVE_COIN_TYPE;
  const coinType = bytesToUtf8Strict(term);
  if (coinType === null) throw new RangeError('A Sui asset term is the coin type as UTF-8 text');
  return coinType;
}
