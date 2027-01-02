import { describe, expect, it } from 'vitest';
import { formatSuiAddress, normalizeSuiAddress, parseSuiAddress } from './address.js';

const MIXED_CASE = '0xAbCdEf';
const NORMALIZED = `0x${'0'.repeat(58)}abcdef`;

describe('Sui addresses', () => {
  it('are spelled with all 64 digits in lowercase', () => {
    expect(normalizeSuiAddress(MIXED_CASE)).toBe(NORMALIZED);
  });

  it('come back from their bytes in that spelling', () => {
    expect(formatSuiAddress(parseSuiAddress(MIXED_CASE))).toBe(NORMALIZED);
  });

  it.each(['', '0x', 'abc', '0xg1', `0x${'a'.repeat(65)}`, ' 0xa', '0xa\n'])(
    'cannot be %j',
    (text) => {
      expect(() => parseSuiAddress(text)).toThrow(
        expect.objectContaining({ code: 'ADDRESS_SHAPE' }) as Error,
      );
    },
  );

  it('cannot be zero', () => {
    expect(() => parseSuiAddress('0x0')).toThrow(
      expect.objectContaining({ code: 'ADDRESS_ZERO' }) as Error,
    );
  });

  it('have 32 bytes', () => {
    expect(() => formatSuiAddress(new Uint8Array(31))).toThrow('32 bytes');
  });
});
