import { bcs } from '@mysten/sui/bcs';
import { deriveObjectID } from '@mysten/sui/utils';
import { concatBytes, hexToBytes } from '@zkpay/core/bytes';
import { describe, expect, it } from 'vitest';
import { formatSuiAddress, parseSuiAddress } from './address.js';
import { deriveSuiDepositRaw } from './deposit.js';

/** Pseudorandom, and the same on every run. */
function createByteSource(seed: number) {
  let state = seed;
  return () =>
    Uint8Array.from({ length: 32 }, () => {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
      return state >>> 24;
    });
}

describe('deriveSuiDepositRaw', () => {
  it('gives the address of the reference case in the contract specification', () => {
    const digest = hexToBytes('00112233445566778899aabbccddeeff'.repeat(2));
    const registryId = new Uint8Array(32).fill(0x11);
    expect(formatSuiAddress(deriveSuiDepositRaw(registryId, parseSuiAddress('0xd'), digest))).toBe(
      '0x14d6e163835272b6c0970e2f51fa71c6a7eea849e9750089705be99b69112f95',
    );
  });

  it('gives what @mysten/sui gives, for 500 deposits', () => {
    const nextBytes = createByteSource(7);
    for (let count = 0; count < 500; count += 1) {
      const [registryId, destination, digest] = [nextBytes(), nextBytes(), nextBytes()];
      const key = bcs.vector(bcs.u8()).serialize(concatBytes([destination, digest])).toBytes();
      expect(formatSuiAddress(deriveSuiDepositRaw(registryId, destination, digest))).toBe(
        deriveObjectID(formatSuiAddress(registryId), 'vector<u8>', key),
      );
    }
  });

  it('refuses parts of another length', () => {
    const part = new Uint8Array(32);
    expect(() => deriveSuiDepositRaw(part, part.subarray(1), part)).toThrow('32 bytes each');
  });
});
