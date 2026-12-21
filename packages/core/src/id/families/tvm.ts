import { isAllZero } from '../../bytes.js';
import { IdError } from '../../errors.js';

export function validateTvmNetworkRef(bytes: Uint8Array): void {
  if (bytes.length !== 4) {
    throw new IdError(
      'ID_NETWORK',
      `tvm network ref must be a 4-byte signed int32 global ID (got ${String(bytes.length)})`,
      'F-tvm-1',
    );
  }
}

export function validateTvmScheme1Anchor(bytes: Uint8Array): void {
  if (bytes.length !== 32) {
    throw new IdError(
      'ID_ANCHOR',
      `tvm/1 anchor must be the 32-byte forwarder code cell hash (got ${String(bytes.length)})`,
      'F-tvm-2',
    );
  }
}

export function validateTvmScheme1Destination(bytes: Uint8Array): void {
  // D-154: exactly 32 bytes (workchain 0 account ID), non-zero, no bound memo.
  if (bytes.length !== 32 || isAllZero(bytes)) {
    throw new IdError(
      'ID_DESTINATION',
      'tvm/1 destination must be a non-zero 32-byte account ID with no bound memo',
      'F-tvm-3',
    );
  }
}

export function validateTvmScheme1Asset(bytes: Uint8Array): void {
  if (bytes.length !== 32 || isAllZero(bytes)) {
    throw new IdError(
      'ID_TERM_VALUE',
      'tvm/1 asset term must be a non-zero 32-byte jetton master account ID',
      'F-tvm-4',
    );
  }
}
