import { describe, expect, it } from 'vitest';
import { EXAMPLE } from '../../test/spec-example.js';
import { hexToBytes } from '../bytes.js';
import { digest, digestHex, markedGroup, parsePaymentRef, paymentRef, randomNonce } from './digest.js';

describe('the digest of a payment', () => {
  it('is the Keccak-256 hash of its payload', () => {
    expect(digestHex(EXAMPLE.payload)).toBe(EXAMPLE.digest);
    expect(digest(EXAMPLE.payload)).toEqual(hexToBytes(EXAMPLE.digest));
  });

  it('gives the payment ref', () => {
    expect(paymentRef(hexToBytes(EXAMPLE.digest))).toBe(EXAMPLE.ref);
  });

  it('gives no payment ref when it is cut', () => {
    expect(() => paymentRef(hexToBytes(EXAMPLE.digest).subarray(0, 6))).toThrow(RangeError);
  });
});

describe('parsePaymentRef', () => {
  it.each(['7W301-Z651K', '7w301-z651k', '7W301Z651K', '7W3O1 Z65lK', ' 7w3 01 - z65Ik '])(
    'reads "%s"',
    (text) => {
      expect(parsePaymentRef(text)).toBe(EXAMPLE.ref);
    },
  );

  it.each([
    ['a missing symbol', '7W301-Z651'],
    ['a letter that Crockford base32 leaves out', '7W301-Z651U'],
  ])('refuses %s', (_what, text) => {
    expect(() => parsePaymentRef(text)).toThrow(RangeError);
  });
});

describe('markedGroup', () => {
  it.each([
    ['0x9F3a6c1e5B7D2048aA61c3f09E4D7B12AA61C3F0', '7D20'],
    ['TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', 'KQxG'],
  ])('picks a group in the middle of %s', (address, marked) => {
    const { groups, index } = markedGroup(address);
    expect(groups.join('')).toBe(address);
    expect(groups[index]).toBe(marked);
  });

  it.each([
    ['abcdefgh', ['abcd', 'efgh'], 0],
    ['abcdefghijkl', ['abcd', 'efgh', 'ijkl'], 1],
  ])('picks the group in the middle of the short text %s', (text, groups, index) => {
    expect(markedGroup(text)).toEqual({ groups, index });
  });

  it.each(['merchant.near', 'sub.merchant.testnet'])('keeps the account name %s whole', (name) => {
    expect(markedGroup(name)).toEqual({ groups: [name], index: -1 });
  });

  it('splits a NEAR account that is no name', () => {
    expect(markedGroup('0u1234567890abcdef1234567890abcdef12345678').groups).toHaveLength(11);
  });

  it('has no group for an empty text', () => {
    expect(markedGroup('')).toEqual({ groups: [], index: -1 });
  });
});

describe('randomNonce', () => {
  it('gives 16 other bytes each time', () => {
    const nonces = Array.from({ length: 1_000 }, () => randomNonce());
    expect(new Set(nonces.map(String)).size).toBe(1_000);
    expect(new Set(nonces.map(({ length }) => length))).toEqual(new Set([16]));
  });
});
