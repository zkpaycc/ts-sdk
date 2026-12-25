import { bytesToUtf8Strict, utf8ToBytes } from '@zkpay/core/bytes';
import { describe, expect, it } from 'vitest';
import { USDC_TYPE } from '../../test/sui/payment.js';
import { SUI_NATIVE_COIN_TYPE, decodeSuiAssetCoinType, encodeSuiCoinType } from './coin-type.js';

describe('encodeSuiCoinType', () => {
  it('writes a coin type as text', () => {
    expect(bytesToUtf8Strict(encodeSuiCoinType(USDC_TYPE))).toBe(USDC_TYPE);
  });

  it.each([
    ['a shortened address', '0x2::usdc::USDC'],
    ['SUI, which needs no asset term', `0x${'2'.padStart(64, '0')}::sui::SUI`],
    ['a package without a type', USDC_TYPE.slice(0, 66)],
    ['thousands of nested types', `${USDC_TYPE}<${'vector<'.repeat(100_000)}u8${'>'.repeat(100_001)}`],
  ])('refuses %s', (_what, coinType) => {
    expect(() => encodeSuiCoinType(coinType)).toThrow(
      expect.objectContaining({ code: 'ADDRESS_SHAPE' }),
    );
  });
});

describe('decodeSuiAssetCoinType', () => {
  it('reads what encodeSuiCoinType wrote', () => {
    expect(decodeSuiAssetCoinType(encodeSuiCoinType(USDC_TYPE))).toBe(USDC_TYPE);
  });

  it.each([null, undefined])('reads SUI from %s', (term) => {
    expect(decodeSuiAssetCoinType(term)).toBe(SUI_NATIVE_COIN_TYPE);
  });

  it('refuses bytes that are no text', () => {
    expect(() => decodeSuiAssetCoinType(Uint8Array.of(0xff, ...utf8ToBytes('::')))).toThrow(
      RangeError,
    );
  });
});
