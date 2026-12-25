import { FAMILY_CODES } from '@zkpay/core';
import { hexToBytes } from '@zkpay/core/bytes';
import { describe, expect, it } from 'vitest';
import { describeNetwork, parseEvmNetwork } from './network.js';

describe('describeNetwork', () => {
  it.each([
    ['eip155:8453', FAMILY_CODES.eip155, '2105'],
    ['sui:testnet', FAMILY_CODES.sui, '4c78adac'],
    ['sui:01020304', FAMILY_CODES.sui, '01020304'],
    ['0x0102', 0x01_00, '0102'],
  ])('is %s', (text, family, ref) => {
    expect(describeNetwork(family, hexToBytes(ref))).toBe(text);
  });
});

describe('parseEvmNetwork', () => {
  it.each([
    ['base-sepolia', 'eip155:84532', '0x014a34'],
    ['eip155:84532', 'eip155:84532', '0x014a34'],
    ['eip155:137', 'eip155:137', '0x89'],
  ])('knows %s', (text, caip2, networkRef) => {
    expect(parseEvmNetwork(text)).toMatchObject({ caip2, networkRef });
  });

  it.each(['polygon', '137', 'eip155:', 'eip155:0', 'sui:testnet', 'solana-devnet'])(
    'refuses %s',
    (text) => {
      expect(() => parseEvmNetwork(text)).toThrow('must name an EVM network');
    },
  );
});
