import { keccak_256 } from '@noble/hashes/sha3.js';
import { AddressError } from '@zkpay/core';
import { bytesToHex, hexToBytes, isAllZero, utf8ToBytes } from '@zkpay/core/bytes';

const ADDRESS_LENGTH = 20;
const ADDRESS_TEXT = /^0x[0-9a-fA-F]{40}$/;

/** Writes the 20 bytes as hex with the capitals of the EIP-55 checksum. */
export function formatEip55Address(bytes: Uint8Array): `0x${string}` {
  if (bytes.length !== ADDRESS_LENGTH) {
    throw new AddressError(
      'ADDRESS_SHAPE',
      `EVM address must be exactly 20 bytes (got ${String(bytes.length)})`,
    );
  }
  const digits = bytesToHex(bytes);
  const checksum = bytesToHex(keccak_256(utf8ToBytes(digits)));
  const cased = Array.from(digits, (digit, index) =>
    (checksum[index] ?? '0') >= '8' ? digit.toUpperCase() : digit,
  );
  return `0x${cased.join('')}`;
}

/**
 * Accepts an address in one case or with a correct EIP-55 checksum. Refuses the zero address, which
 * nobody controls.
 */
export function parseEip55Address(text: string): Uint8Array {
  if (!ADDRESS_TEXT.test(text)) {
    throw new AddressError(
      'ADDRESS_SHAPE',
      `Invalid EVM address "${text}" (expected 0x followed by 40 hex characters)`,
    );
  }
  const bytes = hexToBytes(text);
  const digits = text.slice(2);
  const isMixedCase = digits !== digits.toLowerCase() && digits !== digits.toUpperCase();
  const checksummed = formatEip55Address(bytes);
  if (isMixedCase && text !== checksummed) {
    throw new AddressError(
      'ADDRESS_CHECKSUM',
      `Invalid EIP-55 checksum for "${text}" (expected "${checksummed}")`,
    );
  }
  if (isAllZero(bytes)) {
    throw new AddressError('ADDRESS_ZERO', 'The zero address (0x0000...0000) is forbidden');
  }
  return bytes;
}
