import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, utf8ToBytes } from '../bytes.js';
import { NONCE_BYTES } from './payload.js';

const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CROCKFORD_SET = new Set(CROCKFORD_ALPHABET.split(''));

/** The Keccak-256 hash of a payload, 32 bytes. The deposit address comes from it. */
export function digest(payload: Uint8Array): Uint8Array {
  return keccak_256(payload);
}

/** The digest as 64 lowercase hex characters, without `0x`. */
export function digestHex(payload: Uint8Array): string {
  return bytesToHex(digest(payload));
}

/**
 * The short name of a payment for people, `XXXXX-XXXXX`: the first 50 bits of its digest in
 * Crockford base32. It cannot be turned back into the payment id.
 */
export function paymentRef(digestBytes: Uint8Array): string {
  if (digestBytes.length < 7) {
    throw new RangeError(`Expected 32-byte digest (got ${String(digestBytes.length)} bytes)`);
  }
  // Combine bytes 0..6 (56 bits) and extract the top 50 bits as ten 5-bit big-endian symbols.
  let top56 = 0n;
  for (let i = 0; i < 7; i += 1) {
    top56 = (top56 << 8n) | BigInt(digestBytes[i] ?? 0);
  }
  const top50 = top56 >> 6n;

  let chars = '';
  for (let i = 9; i >= 0; i -= 1) {
    const idx = Number((top50 >> BigInt(i * 5)) & 0x1fn);
    chars += CROCKFORD_ALPHABET[idx] ?? '';
  }

  return `${chars.slice(0, 5)}-${chars.slice(5, 10)}`;
}

/**
 * Reads a payment ref that somebody typed and returns it as `XXXXX-XXXXX`. It takes small letters,
 * `I` and `L` for `1`, `O` for `0`, and any spaces or hyphens. Throws `RangeError` for anything else.
 */
export function parsePaymentRef(text: string): string {
  const stripped = text.replace(/[ \t\r\n-]+/g, '').toUpperCase();
  if (stripped.length !== 10) {
    throw new RangeError(`Payment ref must contain exactly 10 Crockford symbols (got ${String(stripped.length)})`);
  }
  let normalized = '';
  for (const ch of stripped) {
    const mapped = ch === 'I' || ch === 'L' ? '1' : ch === 'O' ? '0' : ch;
    if (!CROCKFORD_SET.has(mapped)) {
      throw new RangeError(`Invalid Crockford character "${ch}" in payment ref`);
    }
    normalized += mapped;
  }
  return `${normalized.slice(0, 5)}-${normalized.slice(5, 10)}`;
}

/**
 * Splits an address into groups of four characters and picks one from the middle for people to
 * compare, always the same one for the same address. A NEAR account name stays whole, with index -1.
 */
export function markedGroup(addressText: string): { groups: string[]; index: number } {
  if (addressText.length === 0) {
    return { groups: [], index: -1 };
  }

  const isNearNamed =
    addressText.includes('.') &&
    !addressText.startsWith('0u') &&
    !/^[0-9a-f]{64}$/.test(addressText);
  if (isNearNamed) {
    return { groups: [addressText], index: -1 };
  }

  const groups: string[] = [];
  for (let i = 0; i < addressText.length; i += 4) {
    groups.push(addressText.slice(i, i + 4));
  }

  const n = groups.length;
  if (n < 5) {
    return { groups, index: Math.floor((n - 1) / 2) };
  }

  const h = keccak_256(utf8ToBytes(addressText));
  const u =
    (((h[0] ?? 0) << 24) | ((h[1] ?? 0) << 16) | ((h[2] ?? 0) << 8) | (h[3] ?? 0)) >>> 0;
  const index = 2 + (u % (n - 4));
  return { groups, index };
}

/** 16 random bytes for the nonce of a new payment id. */
export function randomNonce(): Uint8Array {
  const bytes = new Uint8Array(NONCE_BYTES);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}
