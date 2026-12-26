import { AddressError } from '@zkpay/core';
import { hexToBytes, isAllZero, toPrefixedHex } from '@zkpay/core/bytes';

export const SUI_ADDRESS_LENGTH = 32;

/** Spells an address or object id as `0x` and 64 lowercase digits. */
export function normalizeSuiAddress(text: string): string {
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(text)) {
    throw new AddressError(
      'ADDRESS_SHAPE',
      `Invalid Sui address "${text}" (expected 0x followed by 1 to 64 hex characters)`,
    );
  }
  return `0x${text.slice(2).toLowerCase().padStart(2 * SUI_ADDRESS_LENGTH, '0')}`;
}

/** Leading zeros can be left out. */
export function parseSuiAddress(text: string): Uint8Array {
  const bytes = hexToBytes(normalizeSuiAddress(text));
  if (isAllZero(bytes)) {
    throw new AddressError('ADDRESS_ZERO', 'Zero Sui address (0x0) is forbidden');
  }
  return bytes;
}

export function formatSuiAddress(bytes: Uint8Array): string {
  if (bytes.length !== SUI_ADDRESS_LENGTH) {
    throw new AddressError(
      'ADDRESS_SHAPE',
      `Sui address must be exactly 32 bytes (got ${String(bytes.length)})`,
    );
  }
  return toPrefixedHex(bytes);
}
