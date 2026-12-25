import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, utf8ToBytes } from '@zkpay/core/bytes';
import { decodeSolanaPubkeyRaw, formatSolanaAddress } from './address.js';
import { isOnEd25519Curve } from './curve.js';
import { ASSOCIATED_TOKEN_PROGRAM_ID } from './programs.js';

const PDA_MARKER = utf8ToBytes('ProgramDerivedAddress');
const DEPOSIT_SEED = utf8ToBytes('zkpay');
const ATA_PROGRAM = decodeSolanaPubkeyRaw(ASSOCIATED_TOKEN_PROGRAM_ID);
const KEY_LENGTH = 32;
const MAX_SEEDS = 16;
const MAX_BUMP = 255;

export interface DerivedSolanaAddress {
  readonly addressBytes: Uint8Array;
  readonly address: string;
  readonly bump: number;
}

/** Returns the first address off the curve, trying the bump seeds from 255 down like the runtime. */
export function findProgramAddressSync(
  seeds: readonly Uint8Array[],
  programId: Uint8Array,
): readonly [Uint8Array, number] {
  if (programId.length !== KEY_LENGTH) throw new RangeError('A program id has 32 bytes');
  if (seeds.length >= MAX_SEEDS || seeds.some((seed) => seed.length > KEY_LENGTH)) {
    throw new RangeError('A program address takes at most 15 seeds of at most 32 bytes');
  }
  for (let bump = MAX_BUMP; bump >= 0; bump -= 1) {
    const candidate = sha256(concatBytes([...seeds, Uint8Array.of(bump), programId, PDA_MARKER]));
    if (!isOnEd25519Curve(candidate)) return [candidate, bump];
  }
  throw new Error('No bump seed gives a program address');
}

function deriveFromKeys(
  prefix: readonly Uint8Array[],
  keys: readonly Uint8Array[],
  programId: Uint8Array,
): DerivedSolanaAddress {
  if (keys.some((key) => key.length !== KEY_LENGTH)) {
    throw new RangeError('Every key and digest in a derivation has 32 bytes');
  }
  const [addressBytes, bump] = findProgramAddressSync([...prefix, ...keys], programId);
  return { addressBytes, address: formatSolanaAddress(addressBytes), bump };
}

export function deriveSolanaDepositPda(
  programId: Uint8Array,
  destination: Uint8Array,
  digest: Uint8Array,
): DerivedSolanaAddress {
  return deriveFromKeys([DEPOSIT_SEED], [destination, digest], programId);
}

/** The associated token account, where a wallet sends a token by default. */
export function deriveSolanaAta(
  owner: Uint8Array,
  tokenProgram: Uint8Array,
  mint: Uint8Array,
): DerivedSolanaAddress {
  return deriveFromKeys([], [owner, tokenProgram, mint], ATA_PROGRAM);
}
