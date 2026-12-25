import { describe, expect, it } from 'vitest';
import { familyNameByCode } from './codes.js';

describe('familyNameByCode', () => {
  it.each([
    [0x01, 'eip155'],
    [0x02, 'tron'],
    [0x03, 'solana'],
    [0x04, 'tvm'],
    [0x05, 'sui'],
    [0x06, 'aptos'],
    [0x07, 'starknet'],
    [0x08, 'near'],
    [0x09, 'stellar'],
    [0x0a, 'cosmwasm'],
    [0x0b, 'cardano'],
    [0x0c, 'algorand'],
    [0x0d, 'bip122'],
  ])('knows code %i as %s', (code, name) => {
    expect(familyNameByCode(code)).toBe(name);
  });

  it.each([0x00, 0x0e, 0xff, 0x0101])('has no name for code %i', (code) => {
    expect(familyNameByCode(code)).toBeUndefined();
  });
});
