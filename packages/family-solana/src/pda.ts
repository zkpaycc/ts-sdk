import { sha256 } from '@noble/hashes/sha2.js';
import { base58 } from '@scure/base';
import { AddressError } from '@zkpay/core';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  DEPOSIT_SEED_PREFIX,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from './constants.js';

const PDA_MARKER = new TextEncoder().encode('ProgramDerivedAddress');
const MAX_SEEDS = 16;
const MAX_SEED_LENGTH = 32;

// Ed25519 twisted Edwards field constants matching curve25519-dalek / RFC 8032 §5.1.3.
const ED25519_P =
  57896044618658097711785492504343953926634992332820282019728792003956564819949n;
const ED25519_D =
  37095705934669439343138083508754565189542113879843219016388785533085940283555n;
const ED25519_RM1 =
  19681161376707505956807079304988542015446066515923890162744021073123829784752n;

function modP(a: bigint): bigint {
  const r = a % ED25519_P;
  return r >= 0n ? r : r + ED25519_P;
}

function pow2ModP(x: bigint, times: number): bigint {
  let r = x;
  for (let i = 0; i < times; i += 1) {
    r = (r * r) % ED25519_P;
  }
  return r;
}

function powPMinus5Over8(x: bigint): bigint {
  const x2 = (x * x) % ED25519_P;
  const b2 = (x2 * x) % ED25519_P;
  const b4 = (pow2ModP(b2, 2) * b2) % ED25519_P;
  const b5 = (pow2ModP(b4, 1) * x) % ED25519_P;
  const b10 = (pow2ModP(b5, 5) * b5) % ED25519_P;
  const b20 = (pow2ModP(b10, 10) * b10) % ED25519_P;
  const b40 = (pow2ModP(b20, 20) * b20) % ED25519_P;
  const b80 = (pow2ModP(b40, 40) * b40) % ED25519_P;
  const b160 = (pow2ModP(b80, 80) * b80) % ED25519_P;
  const b240 = (pow2ModP(b160, 80) * b80) % ED25519_P;
  const b250 = (pow2ModP(b240, 10) * b10) % ED25519_P;
  return (pow2ModP(b250, 2) * x) % ED25519_P;
}

function uvRatio(u: bigint, v: bigint): bigint | null {
  const v3 = modP(v * v * v);
  const v7 = modP(v3 * v3 * v);
  const pow = powPMinus5Over8(modP(u * v7));
  let x = modP(u * v3 * pow);
  const vx2 = modP(v * x * x);
  const root1 = x;
  const root2 = modP(x * ED25519_RM1);
  const useRoot1 = vx2 === u;
  const useRoot2 = vx2 === modP(-u);
  if (useRoot1) {
    x = root1;
  } else if (useRoot2) {
    x = root2;
  } else {
    return null;
  }
  if ((x & 1n) === 1n) {
    x = modP(-x);
  }
  return x;
}

/**
 * Pure-JS Ed25519 compressed-point check matching `curve25519-dalek` and `@solana/addresses`.
 */
export function isOnEd25519Curve(bytes: Uint8Array): boolean {
  if (bytes.length !== 32) {
    return false;
  }
  let y = 0n;
  for (let i = 31; i >= 0; i -= 1) {
    const rawByte = bytes[i] ?? 0;
    const masked = i === 31 ? rawByte & 0x7f : rawByte;
    y = (y << 8n) | BigInt(masked);
  }
  const y2 = modP(y * y);
  const u = modP(y2 - 1n);
  const v = modP(ED25519_D * y2 + 1n);
  const x = uvRatio(u, v);
  if (x === null) {
    return false;
  }
  const lastByte = bytes[31] ?? 0;
  if (x === 0n && (lastByte & 0x80) !== 0) {
    return false;
  }
  return true;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Decodes any 32-byte Solana base58 public key (including the all-zero System Program ID).
 */
export function decodeSolanaPubkeyRaw(text: string): Uint8Array {
  if (text.length === 0 || text.length > 44) {
    throw new AddressError('ADDRESS_SHAPE', `Invalid Solana base58 pubkey length: "${text}"`);
  }
  let decoded: Uint8Array;
  try {
    decoded = base58.decode(text);
  } catch {
    throw new AddressError('ADDRESS_SHAPE', `Invalid Solana base58 encoding: "${text}"`);
  }
  if (decoded.length !== 32) {
    throw new AddressError(
      'ADDRESS_SHAPE',
      `Solana pubkey must decode to 32 bytes (got ${String(decoded.length)})`,
    );
  }
  return decoded;
}

/**
 * Parses a Solana address from canonical base58, rejecting the all-zero address (`ADDRESS_ZERO`).
 */
export function parseSolanaAddress(text: string): Uint8Array {
  const bytes = decodeSolanaPubkeyRaw(text);
  let nonZero = false;
  for (const byte of bytes) {
    if (byte !== 0) {
      nonZero = true;
      break;
    }
  }
  if (!nonZero) {
    throw new AddressError(
      'ADDRESS_ZERO',
      'Solana address must not be the all-zero system program address',
    );
  }
  return bytes;
}

/** Formats 32 raw Solana address bytes as canonical base58. */
export function formatSolanaAddress(bytes: Uint8Array): string {
  if (bytes.length !== 32) {
    throw new AddressError(
      'ADDRESS_SHAPE',
      `Expected 32-byte Solana address (got ${String(bytes.length)})`,
    );
  }
  return base58.encode(bytes);
}

/**
 * Pure-JS `create_program_address` returning `null` if the candidate point lies on Ed25519.
 */
export function createProgramAddressSync(
  seeds: readonly Uint8Array[],
  programIdBytes: Uint8Array,
): Uint8Array | null {
  if (programIdBytes.length !== 32) {
    throw new RangeError('programIdBytes must be 32 bytes');
  }
  if (seeds.length > MAX_SEEDS) {
    throw new RangeError(`Too many PDA seeds (${String(seeds.length)} > ${String(MAX_SEEDS)})`);
  }
  let totalLen = programIdBytes.length + PDA_MARKER.length;
  for (const seed of seeds) {
    if (seed.length > MAX_SEED_LENGTH) {
      throw new RangeError(`PDA seed exceeds 32 bytes (${String(seed.length)})`);
    }
    totalLen += seed.length;
  }

  const preimage = new Uint8Array(totalLen);
  let offset = 0;
  for (const seed of seeds) {
    preimage.set(seed, offset);
    offset += seed.length;
  }
  preimage.set(programIdBytes, offset);
  offset += programIdBytes.length;
  preimage.set(PDA_MARKER, offset);

  const candidate = sha256(preimage);
  if (isOnEd25519Curve(candidate)) {
    return null;
  }
  return candidate;
}

/**
 * Pure-JS `find_program_address` returning `[pdaBytes32, canonicalBump]` (searching `255..=0`).
 */
export function findProgramAddressSync(
  seeds: readonly Uint8Array[],
  programIdBytes: Uint8Array,
): readonly [Uint8Array, number] {
  const bumpSeed = new Uint8Array(1);
  const fullSeeds = [...seeds, bumpSeed];
  for (let bump = 255; bump >= 0; bump -= 1) {
    bumpSeed[0] = bump;
    const candidate = createProgramAddressSync(fullSeeds, programIdBytes);
    if (candidate !== null) {
      return [candidate, bump] as const;
    }
  }
  throw new Error('Unable to find a viable Solana PDA bump seed');
}

const ATA_PROGRAM_BYTES = decodeSolanaPubkeyRaw(ASSOCIATED_TOKEN_PROGRAM_ID);
const TOKEN_PROGRAM_BYTES = decodeSolanaPubkeyRaw(TOKEN_PROGRAM_ID);
const TOKEN_2022_PROGRAM_BYTES = decodeSolanaPubkeyRaw(TOKEN_2022_PROGRAM_ID);

/**
 * Derives the canonical `solana/1` deposit PDA from `(programId, destination, digest)`.
 */
export function deriveSolanaDepositPda(
  programIdBytes: Uint8Array,
  destinationBytes: Uint8Array,
  digestBytes: Uint8Array,
): { readonly addressBytes: Uint8Array; readonly address: string; readonly bump: number } {
  if (destinationBytes.length !== 32) {
    throw new RangeError('destinationBytes must be 32 bytes');
  }
  if (digestBytes.length !== 32) {
    throw new RangeError('digestBytes must be 32 bytes');
  }
  const [addressBytes, bump] = findProgramAddressSync(
    [DEPOSIT_SEED_PREFIX, destinationBytes, digestBytes],
    programIdBytes,
  );
  return { addressBytes, address: formatSolanaAddress(addressBytes), bump };
}

/**
 * Derives the standard Associated Token Account (`ATA(owner, tokenProgram, mint)`).
 */
export function deriveSolanaAta(
  ownerBytes: Uint8Array,
  tokenProgramBytes: Uint8Array,
  mintBytes: Uint8Array,
): { readonly addressBytes: Uint8Array; readonly address: string; readonly bump: number } {
  if (ownerBytes.length !== 32 || tokenProgramBytes.length !== 32 || mintBytes.length !== 32) {
    throw new RangeError('ATA inputs (owner, tokenProgram, mint) must each be 32 bytes');
  }
  const [addressBytes, bump] = findProgramAddressSync(
    [ownerBytes, tokenProgramBytes, mintBytes],
    ATA_PROGRAM_BYTES,
  );
  return { addressBytes, address: formatSolanaAddress(addressBytes), bump };
}

export interface DecodedSolanaAssetTerm {
  readonly tokenProgramKind: 'token' | 'token-2022';
  readonly tokenProgramId: typeof TOKEN_PROGRAM_ID | typeof TOKEN_2022_PROGRAM_ID;
  readonly tokenProgramBytes: Uint8Array;
  readonly mintBytes: Uint8Array;
  readonly mint: string;
}

/**
 * Decodes a 33-byte `solana/1` asset term (`1B tokenProgram [0=Token, 1=Token-2022] || 32B mint`).
 */
export function decodeSolanaAssetTerm(raw: Uint8Array): DecodedSolanaAssetTerm {
  if (raw.length !== 33) {
    throw new RangeError(`Solana asset term must be 33 bytes (got ${String(raw.length)})`);
  }
  const kindByte = raw[0];
  const mintBytes = raw.subarray(1, 33);
  const mint = formatSolanaAddress(mintBytes);
  if (kindByte === 0) {
    return {
      tokenProgramKind: 'token',
      tokenProgramId: TOKEN_PROGRAM_ID,
      tokenProgramBytes: TOKEN_PROGRAM_BYTES,
      mintBytes,
      mint,
    };
  }
  if (kindByte === 1) {
    return {
      tokenProgramKind: 'token-2022',
      tokenProgramId: TOKEN_2022_PROGRAM_ID,
      tokenProgramBytes: TOKEN_2022_PROGRAM_BYTES,
      mintBytes,
      mint,
    };
  }
  throw new RangeError(`Unknown Solana token program selector byte: ${String(kindByte)}`);
}

/**
 * Encodes a 33-byte `solana/1` asset term (`1B tokenProgram [0=Token, 1=Token-2022] || 32B mint`).
 */
export function encodeSolanaAssetTerm(
  tokenProgramKind: 'token' | 'token-2022',
  mint: string | Uint8Array,
): Uint8Array {
  const mintBytes = typeof mint === 'string' ? parseSolanaAddress(mint) : mint;
  if (mintBytes.length !== 32) {
    throw new RangeError(`Solana mint must be 32 bytes (got ${String(mintBytes.length)})`);
  }
  const out = new Uint8Array(33);
  out[0] = tokenProgramKind === 'token' ? 0 : 1;
  out.set(mintBytes, 1);
  return out;
}
