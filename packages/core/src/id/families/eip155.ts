import { isAllZero, isValidMinimalNonZeroUint } from '../../bytes.js';
import { IdError } from '../../errors.js';

export function validateEip155NetworkRef(bytes: Uint8Array): void {
  if (!isValidMinimalNonZeroUint(bytes, 1, 32)) {
    throw new IdError(
      'ID_NETWORK',
      'eip155 network ref must be a minimal non-zero big-endian uint of 1..32 bytes',
      'F-eip155-1',
    );
  }
}

export function validateEip155Scheme1Anchor(bytes: Uint8Array): void {
  if (bytes.length !== 20) {
    throw new IdError(
      'ID_ANCHOR',
      `eip155/1 anchor must be 20 bytes (got ${String(bytes.length)})`,
      'F-eip155-2',
    );
  }
}

export function validateEip155Scheme1Destination(bytes: Uint8Array): void {
  if (bytes.length !== 20 || isAllZero(bytes)) {
    throw new IdError(
      'ID_DESTINATION',
      'eip155/1 destination must be a non-zero 20-byte EVM address',
      'F-eip155-3',
    );
  }
}

export function validateEip155Scheme1Asset(bytes: Uint8Array): void {
  if (bytes.length !== 20 || isAllZero(bytes)) {
    throw new IdError(
      'ID_TERM_VALUE',
      'eip155/1 asset term must be a non-zero 20-byte ERC-20 address',
      'F-eip155-4',
    );
  }
}
