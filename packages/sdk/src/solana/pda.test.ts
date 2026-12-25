import { readFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { address, getProgramDerivedAddress, isOffCurveAddress } from '@solana/kit';
import { hexToBytes } from '@zkpay/core/bytes';
import { describe, expect, it } from 'vitest';
import { formatSolanaAddress, parseSolanaAddress } from './address.js';
import { isOnEd25519Curve } from './curve.js';
import { deriveSolanaAta, deriveSolanaDepositPda, findProgramAddressSync } from './pda.js';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from './programs.js';

interface DepositCase {
  readonly name: string;
  readonly programId: string;
  readonly destinationHex: string;
  readonly digestHex: string;
  readonly deposit: string;
  readonly depositBump: number;
  readonly tokenProgram: string | null;
  readonly mint: string | null;
  readonly depositAta: string | null;
  readonly depositAtaBump: number | null;
}

const { cases } = JSON.parse(
  readFileSync(
    new URL('../../test/solana/fixtures/draft-deposit-cases.json', import.meta.url),
    'utf8',
  ),
) as { readonly cases: readonly DepositCase[] };

const DEPOSIT_SEED = new TextEncoder().encode('zkpay');

function sample(...parts: readonly number[]): Uint8Array {
  return sha256(Uint8Array.from(parts));
}

describe('a deposit address', () => {
  it.each(cases)('is the one of the program for $name', (entry) => {
    const { address: deposit, bump } = deriveSolanaDepositPda(
      parseSolanaAddress(entry.programId),
      hexToBytes(entry.destinationHex),
      hexToBytes(entry.digestHex),
    );
    expect({ deposit, bump }).toEqual({ deposit: entry.deposit, bump: entry.depositBump });
  });

  it('covers every case of the program', () => {
    expect(cases).toHaveLength(20);
  });

  it('refuses a key that has no 32 bytes', () => {
    expect(() =>
      deriveSolanaDepositPda(sample(1), sample(2).slice(1), sample(3)),
    ).toThrow(RangeError);
  });
});

describe('a token account of a deposit', () => {
  it.each(cases.filter(({ mint }) => mint !== null))(
    'is the one of the program for $name',
    ({ deposit, tokenProgram, mint, depositAta, depositAtaBump }) => {
      const account = deriveSolanaAta(
        parseSolanaAddress(deposit),
        parseSolanaAddress(tokenProgram ?? ''),
        parseSolanaAddress(mint ?? ''),
      );
      expect(account).toMatchObject({ address: depositAta, bump: depositAtaBump });
    },
  );
});

describe('derived addresses', () => {
  it('are those of Kit for 500 payments and their token accounts', async () => {
    for (let index = 0; index < 500; index += 1) {
      const [program, destination, digest, mint] = [1, 2, 3, 4].map((part) =>
        sample(index >> 8, index & 0xff, part),
      ) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
      const tokenProgram = parseSolanaAddress(
        index % 2 === 0 ? TOKEN_PROGRAM_ID : TOKEN_2022_PROGRAM_ID,
      );

      const deposit = deriveSolanaDepositPda(program, destination, digest);
      const account = deriveSolanaAta(deposit.addressBytes, tokenProgram, mint);

      expect([deposit.address, deposit.bump]).toEqual(
        await getProgramDerivedAddress({
          programAddress: address(formatSolanaAddress(program)),
          seeds: [DEPOSIT_SEED, destination, digest],
        }),
      );
      expect([account.address, account.bump]).toEqual(
        await getProgramDerivedAddress({
          programAddress: address(ASSOCIATED_TOKEN_PROGRAM_ID),
          seeds: [deposit.addressBytes, tokenProgram, mint],
        }),
      );
    }
  });

  it('refuses more or longer seeds than the runtime takes', () => {
    const program = sample(1);
    const seeds = Array.from({ length: 16 }, () => new Uint8Array(1));
    expect(() => findProgramAddressSync(seeds, program)).toThrow(RangeError);
    expect(() => findProgramAddressSync([new Uint8Array(33)], program)).toThrow(RangeError);
    expect(findProgramAddressSync(seeds.slice(1), program)[0]).toHaveLength(32);
  });
});

describe('the curve check', () => {
  const LAST_BYTE = 31;
  const point = (first: number, middle: number, last: number): Uint8Array => {
    const bytes = new Uint8Array(32).fill(middle);
    bytes[0] = first;
    bytes[LAST_BYTE] = last;
    return bytes;
  };

  it.each([
    ['y = 0', point(0, 0, 0)],
    ['the neutral point', point(1, 0, 0)],
    ['the neutral point with a negative zero', point(1, 0, 0x80)],
    ['the largest y', point(0xff, 0xff, 0x7f)],
    ['the largest y with the sign bit', point(0xff, 0xff, 0xff)],
    ['y = p - 1', point(0xec, 0xff, 0x7f)],
    ['y = p - 1 with a negative zero', point(0xec, 0xff, 0xff)],
  ])('agrees with Kit on %s', (_name, bytes) => {
    expect(isOnEd25519Curve(bytes)).toBe(!isOffCurveAddress(address(formatSolanaAddress(bytes))));
  });
});
