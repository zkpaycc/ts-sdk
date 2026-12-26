import { sha256 } from '@noble/hashes/sha2.js';
import { UnsupportedAnchorError, type VerifiedAnchor } from '@zkpay/core';
import { concatBytes, toPrefixedHex } from '@zkpay/core/bytes';
import { concat, getContractAddress } from 'viem';
import { describe, expect, it } from 'vitest';
import { makeEvmPayment } from '../../test/evm/payment.js';
import { formatEip55Address } from './address.js';
import { computeDepositAddress, deriveDeposit } from './deposit.js';
import { schemeConstants } from './scheme.js';
import { EIP155_1_SCHEME } from './schemes/eip155-1.gen.js';

function sampleBytes(seed: number, length: number): Uint8Array {
  return sha256(Uint8Array.of(seed >> 8, seed & 0xff)).slice(0, length);
}

describe('computeDepositAddress', () => {
  it('gives the address from the worked example of the contract page', () => {
    const raw = computeDepositAddress({
      factory: new Uint8Array(20).fill(0x33),
      implementation: new Uint8Array(20).fill(0x11),
      destination: new Uint8Array(20).fill(0x22),
      digest: new Uint8Array(32).fill(0x44),
    });
    expect(formatEip55Address(raw)).toBe('0x7e55C921bF5146Fa41C81F8fcE3019b3bC3187D1');
  });

  it('agrees with viem on 500 samples', () => {
    for (let seed = 0; seed < 2_000; seed += 4) {
      const parts = {
        factory: sampleBytes(seed, 20),
        implementation: sampleBytes(seed + 1, 20),
        destination: sampleBytes(seed + 2, 20),
        digest: sampleBytes(seed + 3, 32),
      };
      const expected = getContractAddress({
        opcode: 'CREATE2',
        from: toPrefixedHex(parts.factory),
        salt: toPrefixedHex(parts.digest),
        bytecode: concat([
          EIP155_1_SCHEME.depositCreationPrefix,
          EIP155_1_SCHEME.runtimeHead,
          toPrefixedHex(parts.implementation),
          EIP155_1_SCHEME.runtimeMid,
          toPrefixedHex(parts.destination),
        ]),
      });
      expect(formatEip55Address(computeDepositAddress(parts))).toBe(expected);
    }
  });
});

describe('deriveDeposit', () => {
  it('refuses an anchor that nobody checked', async () => {
    const { id, anchor } = await makeEvmPayment();
    const copy = { ...anchor } as VerifiedAnchor;
    expect(() => deriveDeposit(id, copy)).toThrow(UnsupportedAnchorError);
  });
});

describe('schemeConstants', () => {
  it('computes the addresses that the testnets run', () => {
    expect(schemeConstants()).toMatchObject({
      scheme: 1,
      status: 'draft',
      factory: '0xBcf93629b2617D5Cc2c624Fe33Faf71AD27a4676',
      implementation: '0x37389053714D5766d5ed3C5914c65B156552518e',
    });
  });

  it('hands out copies, so that a caller cannot change the scheme', () => {
    const { factoryBytes } = schemeConstants();
    const original = concatBytes([factoryBytes]);
    factoryBytes.fill(0);
    expect(schemeConstants().factoryBytes).toEqual(original);
  });
});
