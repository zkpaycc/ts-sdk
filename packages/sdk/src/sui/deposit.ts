import { blake2b } from '@noble/hashes/blake2.js';
import { digest, type DecodedId, type Deposit, type VerifiedAnchor } from '@zkpay/core';
import { assertVerifiedAnchorForId } from '@zkpay/core/adapter-internal';
import { concatBytes, hexToBytes } from '@zkpay/core/bytes';
import { SUI_ADDRESS_LENGTH, formatSuiAddress } from './address.js';

/** `HashingIntentScope::ChildObjectId` */
const CHILD_OBJECT_ID = hexToBytes('f0');
/** The key is a `vector<u8>` of 64 bytes. Its BCS form is one byte longer, and that length is a `u64`. */
const KEY_LENGTH = hexToBytes('4100000000000000');
const KEY_VECTOR_LENGTH = hexToBytes('40');
/** BCS of the type tag `0x2::derived_object::DerivedObjectKey<vector<u8>>` */
const KEY_TYPE = hexToBytes(
  '0700000000000000000000000000000000000000000000000000000000000000020e646572697665645f6f626a65637410446572697665644f626a6563744b6579010601',
);

/**
 * The object id that `derived_object::derive_address` gives on chain, for a caller that knows the parts
 * of a payment and not its id.
 */
export function deriveSuiDepositRaw(
  registryId: Uint8Array,
  destination: Uint8Array,
  digest: Uint8Array,
): Uint8Array {
  if ([registryId, destination, digest].some(({ length }) => length !== SUI_ADDRESS_LENGTH)) {
    throw new RangeError('The registry id, the destination and the digest have 32 bytes each');
  }
  const preimage = concatBytes([
    CHILD_OBJECT_ID,
    registryId,
    KEY_LENGTH,
    KEY_VECTOR_LENGTH,
    destination,
    digest,
    KEY_TYPE,
  ]);
  return blake2b(preimage, { dkLen: SUI_ADDRESS_LENGTH });
}

export function deriveDeposit(id: DecodedId, anchor: VerifiedAnchor): Deposit {
  assertVerifiedAnchorForId(id, anchor, 'sui');
  const raw = deriveSuiDepositRaw(anchor.anchor, id.fields.destination, digest(id.payload));
  return {
    family: 'sui',
    scheme: id.fields.scheme,
    address: formatSuiAddress(raw),
    raw,
    extras: { registryId: formatSuiAddress(anchor.anchor) },
  };
}
