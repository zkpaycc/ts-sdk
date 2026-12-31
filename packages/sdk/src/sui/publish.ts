import { blake2b } from '@noble/hashes/blake2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import type { AnchorFailure } from '@zkpay/core';
import { concatBytes, toPrefixedHex, utf8ToBytes } from '@zkpay/core/bytes';
import { formatSuiAddress } from './address.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';

const { publishStartLength, publishStartHash } = SUI_1_SCHEME;
const SENDER_LENGTH = 32;
/** The list of gas coins comes after the sender, and starts with their number. */
const GAS_COINS_START = publishStartLength + SENDER_LENGTH;
/** `HashingIntentScope::RegularObjectId` */
const REGULAR_OBJECT_ID = Uint8Array.of(0xf1);

interface PublishedIds {
  readonly packageId: string;
  readonly registryId: string;
}

function isOurPublish(transaction: Uint8Array): boolean {
  const start = transaction.subarray(0, publishStartLength);
  return toPrefixedHex(keccak_256(start)) === publishStartHash;
}

const hash = (parts: readonly Uint8Array[]): Uint8Array => blake2b(concatBytes(parts), { dkLen: 32 });

function hasCreated(transaction: Uint8Array, { packageId, registryId }: PublishedIds): boolean {
  const digest = hash([utf8ToBytes('TransactionData::'), transaction]);
  const createdId = (number: number): string =>
    formatSuiAddress(hash([REGULAR_OBJECT_ID, digest, Uint8Array.of(number, 0, 0, 0, 0, 0, 0, 0)]));
  /** Without gas coins an address balance pays. Sui then makes a coin of it, which is number 0. */
  const packageNumber = transaction[GAS_COINS_START] === 0 ? 1 : 0;
  return createdId(packageNumber) === packageId && createdId(packageNumber + 1) === registryId;
}

/**
 * Sui makes the id of a new object from the hash of the transaction, so only the one that made
 * this `Registry` passes, and it holds all of the code. A node can't fake that. It can still claim
 * that a transaction ran which never did, and then there is no contract behind the id.
 */
export function findPublishFailure(
  transaction: Uint8Array,
  ids: PublishedIds,
): AnchorFailure | undefined {
  if (!isOurPublish(transaction)) return 'code-mismatch';
  return hasCreated(transaction, ids) ? undefined : 'anchor-mismatch';
}
