import { blake2b } from '@noble/hashes/blake2.js';
import { base64 } from '@scure/base';
import type { AnchorFailure } from '@zkpay/core';
import { bytesEqual, concatBytes, utf8ToBytes } from '@zkpay/core/bytes';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';

const TRANSACTION_DATA_V1 = Uint8Array.of(0);
/** The sender and the gas come after it. */
const PUBLISH_START = concatBytes([
  TRANSACTION_DATA_V1,
  base64.decode(SUI_1_SCHEME.publishKindBase64),
]);
/** `HashingIntentScope::RegularObjectId` */
const REGULAR_OBJECT_ID = Uint8Array.of(0xf1);
/** 0, or 1 when an address balance paid the gas, because Sui then makes a coin first. */
const PACKAGE_NUMBERS = [0, 1];

export interface PublishedIds {
  readonly packageId: Uint8Array;
  readonly registryId: Uint8Array;
}

const hash = (parts: readonly Uint8Array[]): Uint8Array => blake2b(concatBytes(parts), { dkLen: 32 });

function hasCreated(transaction: Uint8Array, { packageId, registryId }: PublishedIds): boolean {
  const digest = hash([utf8ToBytes('TransactionData::'), transaction]);
  const createdId = (number: number): Uint8Array =>
    hash([REGULAR_OBJECT_ID, digest, Uint8Array.of(number, 0, 0, 0, 0, 0, 0, 0)]);
  return PACKAGE_NUMBERS.some(
    (number) =>
      bytesEqual(createdId(number), packageId) && bytesEqual(createdId(number + 1), registryId),
  );
}

/**
 * No node has to be trusted for this. Sui makes the id of a new object from the hash of the
 * transaction, so only the one that made this `Registry` passes, and it holds all of the code.
 */
export function findPublishFailure(
  transaction: Uint8Array,
  ids: PublishedIds,
): AnchorFailure | undefined {
  if (!bytesEqual(transaction.subarray(0, PUBLISH_START.length), PUBLISH_START)) {
    return 'code-mismatch';
  }
  return hasCreated(transaction, ids) ? undefined : 'anchor-mismatch';
}
