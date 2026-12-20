import { bytesToUtf8Strict } from '../../bytes.js';
import { IdError } from '../../errors.js';

const NEAR_NETWORK_REF_RE = /^[a-z0-9-]{1,32}$/;
const NEAR_ACCOUNT_ID_RE = /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/;

/**
 * Validates a NEAR account ID matching `near-account-id` 3.0.0 (`F-near-3` / `F-near-4`,
 * verified empirically in `docs/research/evidence/near-account-id/`).
 */
export function isValidNearAccountId(accountId: string): boolean {
  if (accountId.length < 2 || accountId.length > 64) return false;
  return NEAR_ACCOUNT_ID_RE.test(accountId);
}

export function validateNearNetworkRef(bytes: Uint8Array): void {
  if (bytes.length < 1 || bytes.length > 32) {
    throw new IdError(
      'ID_NETWORK',
      `near network ref must be 1..32 ASCII bytes (got ${String(bytes.length)})`,
      'F-near-1',
    );
  }
  const text = bytesToUtf8Strict(bytes);
  if (text === null || !NEAR_NETWORK_REF_RE.test(text)) {
    throw new IdError(
      'ID_NETWORK',
      'near network ref must match lowercase ASCII [a-z0-9-]+',
      'F-near-1',
    );
  }
}

export function validateNearScheme1Anchor(bytes: Uint8Array): void {
  if (bytes.length !== 32) {
    throw new IdError(
      'ID_ANCHOR',
      `near/1 anchor must be the 32-byte global contract code hash (got ${String(bytes.length)})`,
      'F-near-2',
    );
  }
}

export function validateNearScheme1Destination(bytes: Uint8Array): void {
  const text = bytesToUtf8Strict(bytes);
  if (text === null || !isValidNearAccountId(text)) {
    throw new IdError(
      'ID_DESTINATION',
      'near/1 destination must be a valid NEAR account ID (2..64 bytes, near-account-id 3.0.0)',
      'F-near-3',
    );
  }
}

export function validateNearScheme1Asset(bytes: Uint8Array): void {
  const text = bytesToUtf8Strict(bytes);
  if (text === null || !isValidNearAccountId(text)) {
    throw new IdError(
      'ID_TERM_VALUE',
      'near/1 asset term must be a valid NEP-141 NEAR account ID (2..64 bytes, near-account-id 3.0.0)',
      'F-near-4',
    );
  }
}
