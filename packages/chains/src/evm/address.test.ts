import { describe, expect, it } from 'vitest';
import { formatEip55Address, parseEip55Address } from './address.js';

const CHECKSUMMED = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

describe('parseEip55Address', () => {
  it.each([
    ['a correct checksum', CHECKSUMMED],
    ['lower case', CHECKSUMMED.toLowerCase()],
    ['upper case', `0x${CHECKSUMMED.slice(2).toUpperCase()}`],
  ])('reads an address in %s', (_name, text) => {
    expect(formatEip55Address(parseEip55Address(text))).toBe(CHECKSUMMED);
  });

  it.each([
    ['ADDRESS_SHAPE', 'shop.eth'],
    ['ADDRESS_SHAPE', '0x1234'],
    ['ADDRESS_SHAPE', CHECKSUMMED.slice(2)],
    ['ADDRESS_CHECKSUM', CHECKSUMMED.replace('C51', 'c51')],
    ['ADDRESS_ZERO', `0x${'0'.repeat(40)}`],
  ])('refuses with %s: %s', (code, text) => {
    expect(() => parseEip55Address(text)).toThrow(expect.objectContaining({ code }));
  });
});

describe('formatEip55Address', () => {
  it('refuses anything but 20 bytes', () => {
    expect(() => formatEip55Address(new Uint8Array(19))).toThrow(
      expect.objectContaining({ code: 'ADDRESS_SHAPE' }),
    );
  });
});
