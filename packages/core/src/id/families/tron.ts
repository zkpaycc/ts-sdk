import { isAllZero, isValidMinimalNonZeroUint } from '../../bytes.js';
import { IdError } from '../../errors.js';

export function validateTronNetworkRef(bytes: Uint8Array): void {
  if (!isValidMinimalNonZeroUint(bytes, 1, 32)) {
    throw new IdError(
      'ID_NETWORK',
      'tron network ref must be a minimal non-zero big-endian uint of 1..32 bytes',
      'F-tron-1',
    );
  }
}

export function validateTronScheme1Anchor(bytes: Uint8Array): void {
  if (bytes.length !== 20) {
    throw new IdError(
      'ID_ANCHOR',
      `tron/1 anchor must be 20 bytes in VM form without 0x41 prefix (got ${String(bytes.length)})`,
      'F-tron-2',
    );
  }
}

export function validateTronScheme1Destination(bytes: Uint8Array): void {
  if (bytes.length !== 20 || isAllZero(bytes)) {
    throw new IdError(
      'ID_DESTINATION',
      'tron/1 destination must be a non-zero 20-byte VM address',
      'F-tron-3',
    );
  }
}

export function validateTronScheme1Asset(bytes: Uint8Array): void {
  // Option (a): 20-byte non-zero TRC-20 contract in VM form.
  if (bytes.length === 20) {
    if (isAllZero(bytes)) {
      throw new IdError('ID_TERM_VALUE', 'tron/1 TRC-20 asset must not be all zeros', 'F-tron-4');
    }
    return;
  }
  // Option (b): 0x10 prefix + minimal non-zero BE uint of 1..8 bytes (TRC-10 token ID).
  if (
    bytes.length >= 2 &&
    bytes.length <= 9 &&
    bytes[0] === 0x10 &&
    isValidMinimalNonZeroUint(bytes.subarray(1), 1, 8)
  ) {
    return;
  }
  throw new IdError(
    'ID_TERM_VALUE',
    'tron/1 asset term must be a non-zero 20-byte TRC-20 address or 0x10 + 1..8 byte minimal TRC-10 ID',
    'F-tron-4',
  );
}
