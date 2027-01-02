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
/** The key is a `u64` (8 bytes LE). */
const U64_KEY_LENGTH = hexToBytes('0800000000000000');
/** BCS of the type tag `0x2::derived_object::DerivedObjectKey<u64>` */
const U64_KEY_TYPE = hexToBytes(
  '0700000000000000000000000000000000000000000000000000000000000000020e646572697665645f6f626a65637410446572697665644f626a6563744b65790102',
);

const REGISTRY_BCS_LENGTH = 72;
const ROOT_BCS_LENGTH = 40;

export interface ParsedSuiRegistry {
  readonly id: Uint8Array;
  readonly root: Uint8Array;
  readonly index: bigint;
}

export interface ParsedSuiRoot {
  readonly id: Uint8Array;
  readonly count: bigint;
}

export function deriveSuiRegistryIdRaw(rootId: Uint8Array, index: bigint): Uint8Array {
  if (rootId.length !== SUI_ADDRESS_LENGTH) {
    throw new RangeError('The root id has 32 bytes');
  }
  if (index < 0n || index > 0xffff_ffff_ffff_ffffn) {
    throw new RangeError('The registry index must fit in a u64');
  }
  const indexBytes = new Uint8Array(8);
  new DataView(indexBytes.buffer).setBigUint64(0, index, true);
  return blake2b(concatBytes([CHILD_OBJECT_ID, rootId, U64_KEY_LENGTH, indexBytes, U64_KEY_TYPE]), {
    dkLen: SUI_ADDRESS_LENGTH,
  });
}

export function deriveSuiRegistryId(rootId: string, index: bigint | number): string {
  const clean = rootId.startsWith('0x') || rootId.startsWith('0X') ? rootId.slice(2) : rootId;
  const padded = clean.padStart(64, '0');
  if (!/^[0-9a-f]{64}$/i.test(padded)) throw new RangeError('Invalid Sui root id');
  return formatSuiAddress(deriveSuiRegistryIdRaw(hexToBytes(padded), BigInt(index)));
}

export function parseSuiRegistryBcs(bcs: Uint8Array): ParsedSuiRegistry | null {
  if (bcs.length !== REGISTRY_BCS_LENGTH) return null;
  const view = new DataView(bcs.buffer, bcs.byteOffset, bcs.byteLength);
  return {
    id: bcs.slice(0, 32),
    root: bcs.slice(32, 64),
    index: view.getBigUint64(64, true),
  };
}

export function parseSuiRootBcs(bcs: Uint8Array): ParsedSuiRoot | null {
  if (bcs.length !== ROOT_BCS_LENGTH) return null;
  const view = new DataView(bcs.buffer, bcs.byteOffset, bcs.byteLength);
  return {
    id: bcs.slice(0, 32),
    count: view.getBigUint64(32, true),
  };
}

export const MAX_SUI_REGISTRY_INDEX = 1024;

export function findSuiRegistryIndex(
  rootId: Uint8Array,
  registryId: Uint8Array,
  maxIndex = MAX_SUI_REGISTRY_INDEX,
): number | undefined {
  if (rootId.length !== SUI_ADDRESS_LENGTH || registryId.length !== SUI_ADDRESS_LENGTH) {
    return undefined;
  }
  for (let index = 0; index < maxIndex; index += 1) {
    const candidate = deriveSuiRegistryIdRaw(rootId, BigInt(index));
    if (candidate.every((byte, i) => byte === registryId[i])) return index;
  }
  return undefined;
}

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
