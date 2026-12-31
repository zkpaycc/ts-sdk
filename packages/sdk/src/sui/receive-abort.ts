import type { SuiClientTypes } from '@mysten/sui/client';
import type { Transaction } from '@mysten/sui/transactions';
import { RpcError } from '../errors.js';
import { normalizeSuiAddress } from './address.js';

const SUI_FRAMEWORK_PACKAGE = normalizeSuiAddress('0x2');
const RECEIVE_ABORT_CODE = '3';
const STALE_RECEIVE_REF =
  /(?:provided version doesn't match for object (0x[0-9a-f]+)\b|\bObject (0x[0-9a-f]+) not found\b)/i;

/** True when `0x2::transfer::receive_impl` aborted because a Receiving coin changed version or was already received. */
export function isSuiReceiveAbort(
  error: SuiClientTypes.ExecutionError | null | undefined,
): boolean {
  if (error?.$kind !== 'MoveAbort') return false;
  const { abortCode, location } = error.MoveAbort;
  if (abortCode !== RECEIVE_ABORT_CODE || location?.module !== 'transfer' || !location.package) {
    return false;
  }
  try {
    return normalizeSuiAddress(location.package) === SUI_FRAMEWORK_PACKAGE;
  } catch {
    return false;
  }
}

/**
 * True when `resolve_transaction` rejected a Receiving coin ref because it was deleted or its
 * version changed before Move ran.
 */
export function isSuiReceiveRefConflict(error: unknown, transaction: Transaction): boolean {
  if (!(error instanceof RpcError)) return false;
  const match = STALE_RECEIVE_REF.exec(error.message);
  const objectId = match?.[1] ?? match?.[2];
  if (objectId === undefined) return false;
  const receivingIds = new Set<string>();
  for (const input of transaction.getData().inputs) {
    if (input.$kind === 'Object' && input.Object.$kind === 'Receiving') {
      receivingIds.add(normalizeSuiAddress(input.Object.Receiving.objectId));
    }
  }
  try {
    return receivingIds.has(normalizeSuiAddress(objectId));
  } catch {
    return false;
  }
}
