import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, utf8ToBytes } from '../bytes.js';
import { NONCE_BYTES } from './payload.js';

const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CROCKFORD_SET = new Set(CROCKFORD_ALPHABET.split(''));

/** Computes the 32-byte Keccak-256 digest of a canonical payment ID payload (`SPEC.md` Section 5.1). */
export function digest(payload: Uint8Array): Uint8Array {
  return keccak_256(payload);
}

/** Returns the 64-character lowercase hex digest with no `0x` prefix (`D-25`). */
export function digestHex(payload: Uint8Array): string {
  return bytesToHex(digest(payload));
}

/**
 * Derives the 10-symbol Crockford payment ref (`XXXXX-XXXXX`) from the first 50 bits of `digestBytes`
 * (`SPEC.md` Section 5.2, `D-104`).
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
 * Normalizes a user-entered payment ref: case-insensitive, ignores ASCII spaces and hyphens,
 * maps `I`/`L` -> `1` and `O` -> `0`, and returns canonical `XXXXX-XXXXX`.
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
 * Splits a display address into 4-character groups and selects a deterministic middle marked group
 * (`D-73`, `D-172`). NEAR named accounts (containing `.`, neither `0u` universal nor 64-hex implicit)
 * return `{ groups: [addressText], index: -1 }` so human-readable names stay intact.
 */
export function markedGroup(addressText: string): { groups: string[]; index: number } {
  if (addressText.length === 0) {
    return { groups: [], index: -1 };
  }

  // NEAR named-account exception (D-172): e.g. "merchant.near", "sub.merchant.testnet".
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

/** Generates a 16-byte CSPRNG nonce (`D-16`) using Web Crypto (`crypto.getRandomValues`). */
export function randomNonce(): Uint8Array {
  const bytes = new Uint8Array(NONCE_BYTES);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

/**
 * Computes a deterministic, private 16-byte order-bound nonce:
 * `HMAC-SHA256(merchantSecret, utf8(orderId))[0..16]` (`D-16`).
 * Rejects secrets shorter than 32 bytes.
 */
export function orderNonce(merchantSecret: Uint8Array, orderId: string): Uint8Array {
  if (merchantSecret.length < 32) {
    throw new RangeError(
      `merchantSecret must be at least 32 bytes (got ${String(merchantSecret.length)})`,
    );
  }
  const mac = hmac(sha256, merchantSecret, utf8ToBytes(orderId));
  return mac.slice(0, NONCE_BYTES);
}
