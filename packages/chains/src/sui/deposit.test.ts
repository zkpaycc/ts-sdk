import { bcs } from '@mysten/sui/bcs';
import { deriveObjectID } from '@mysten/sui/utils';
import { concatBytes, hexToBytes } from '@zkpay/core/bytes';
import { describe, expect, it } from 'vitest';
import { formatSuiAddress, parseSuiAddress } from './address.js';
import { deriveSuiDepositRaw, deriveSuiRegistryId, findSuiRegistryIndex, parseSuiRegistryBcs, parseSuiRootBcs } from './deposit.js';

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

describe('deriveSuiRegistryId and BCS parsers', () => {
  const rootHex = `0x${'11'.repeat(32)}`;
  const rootRaw = new Uint8Array(32).fill(0x11);

  it('matches the Move golden vectors for indices 0, 1, and 42', () => {
    expect(deriveSuiRegistryId(rootHex, 0)).toBe(
      '0x5f28dc2a11977d3a651015f273ad3b72c6eca9abb71042326805133ee7fc881f',
    );
    expect(deriveSuiRegistryId(rootHex, 1)).toBe(
      '0x50cc618ccf1c58e39e111bd464f2c18eb7df38d3da9ed24244d13d9446634654',
    );
    expect(deriveSuiRegistryId(rootHex, 42)).toBe(
      '0xbea5467a253c2a1659cb791357f9b17ab91d32c93a4cd621eaf548c9a3980190',
    );
  });

  it('finds registry index for shards derived from the root and rejects others', () => {
    const reg42 = parseSuiAddress(deriveSuiRegistryId(rootHex, 42));
    expect(findSuiRegistryIndex(rootRaw, reg42)).toBe(42);
    expect(findSuiRegistryIndex(rootRaw, new Uint8Array(32).fill(0x99))).toBeUndefined();
  });

  it('parses 72-byte Registry BCS and 40-byte Root BCS strictly', () => {
    const regBytes = new Uint8Array(72);
    regBytes.fill(0xaa, 0, 32);
    regBytes.fill(0xbb, 32, 64);
    new DataView(regBytes.buffer).setBigUint64(64, 7n, true);
    const reg = parseSuiRegistryBcs(regBytes);
    expect(reg?.index).toBe(7n);
    expect(reg?.id[0]).toBe(0xaa);
    expect(reg?.root[0]).toBe(0xbb);
    expect(parseSuiRegistryBcs(regBytes.subarray(0, 71))).toBeNull();

    const rootBytes = new Uint8Array(40);
    rootBytes.fill(0xcc, 0, 32);
    new DataView(rootBytes.buffer).setBigUint64(32, 3n, true);
    const root = parseSuiRootBcs(rootBytes);
    expect(root?.count).toBe(3n);
    expect(root?.id[0]).toBe(0xcc);
    expect(parseSuiRootBcs(rootBytes.subarray(0, 39))).toBeNull();
  });
});
