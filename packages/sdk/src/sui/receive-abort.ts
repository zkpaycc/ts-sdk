import type { SuiClientTypes } from '@mysten/sui/client';
import type { Transaction } from '@mysten/sui/transactions';
import { RpcError } from '../errors.js';
import { normalizeSuiAddress } from './address.js';

const SUI_FRAMEWORK_PACKAGE = normalizeSuiAddress('0x2');
const STALE_RECEIVE_REF =
  /(?:provided version doesn't match for object (0x[0-9a-f]+)\b|\bObject (0x[0-9a-f]+) not found\b)/i;

type ExecutionError = SuiClientTypes.ExecutionError | null | undefined;

function isFrameworkAbort(error: ExecutionError, module: string, code: string): boolean {
  if (error?.$kind !== 'MoveAbort') return false;
  const { abortCode, location } = error.MoveAbort;
  if (abortCode !== code || location?.module !== module || !location.package) return false;
  try {
    return normalizeSuiAddress(location.package) === SUI_FRAMEWORK_PACKAGE;
  } catch {
    return false;
  }
}

/** True when `0x2::transfer::receive_impl` aborted because a Receiving coin changed version or was already received. */
export function isSuiReceiveAbort(error: ExecutionError): boolean {
  return isFrameworkAbort(error, 'transfer', '3');
}

/** True when somebody else swept a coin or the address balance first. */
export function isSuiSweepConflict(error: ExecutionError): boolean {
  return isSuiReceiveAbort(error) || isFrameworkAbort(error, 'funds_accumulator', '5');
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
