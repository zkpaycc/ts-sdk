import { DESTINATION_REFUSAL_CODES, type DestinationCheck } from '@zkpay/core';
import type { SuiReader } from '../types.js';
import { formatSuiAddress } from './address.js';

/** Nobody could spend money that is sent to the id of an object. */
export async function checkDestination(
  destination: Uint8Array,
  reader: SuiReader,
): Promise<DestinationCheck> {
  try {
    return (await reader.getObject(formatSuiAddress(destination))) === null
      ? { status: 'accepted' }
      : { status: 'refused', code: DESTINATION_REFUSAL_CODES.isObject };
  } catch (cause: unknown) {
    return { status: 'unchecked', reason: 'reader-failed', cause };
  }
}
