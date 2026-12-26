import { keccak_256 } from '@noble/hashes/sha3.js';
import {
  UnsupportedAnchorError,
  digest,
  type DecodedId,
  type Deposit,
  type VerifiedAnchor,
} from '@zkpay/core';
import { assertVerifiedAnchorForId } from '@zkpay/core/adapter-internal';
import { concatBytes, hexToBytes } from '@zkpay/core/bytes';
import { formatEip55Address } from './address.js';
import { computeCreate2Address } from './create2.js';
import { EIP155_1_SCHEME } from './schemes/eip155-1.gen.js';

const CREATION_PREFIX = hexToBytes(EIP155_1_SCHEME.depositCreationPrefix);
const RUNTIME_HEAD = hexToBytes(EIP155_1_SCHEME.runtimeHead);
const RUNTIME_MIDDLE = hexToBytes(EIP155_1_SCHEME.runtimeMid);

export interface DepositParts {
  readonly factory: Uint8Array;
  readonly implementation: Uint8Array;
  readonly destination: Uint8Array;
  readonly digest: Uint8Array;
}

/** The deposit is a small proxy whose code names the implementation and the destination. */
export function computeDepositAddress({
  factory,
  implementation,
  destination,
  digest: salt,
}: DepositParts): Uint8Array {
  const initcode = concatBytes([
    CREATION_PREFIX,
    RUNTIME_HEAD,
    implementation,
    RUNTIME_MIDDLE,
    destination,
  ]);
  return computeCreate2Address(factory, salt, keccak_256(initcode));
}

export function deriveDeposit(id: DecodedId, anchor: VerifiedAnchor): Deposit {
  assertVerifiedAnchorForId(id, anchor, 'eip155');
  const implementation = anchor.constants['implementationBytes'];
  if (!(implementation instanceof Uint8Array) || implementation.length !== 20) {
    throw new UnsupportedAnchorError('The anchor names no implementation', 'anchor-mismatch');
  }
  const raw = computeDepositAddress({
    factory: anchor.anchor,
    implementation,
    destination: id.fields.destination,
    digest: digest(id.payload),
  });
  return {
    family: 'eip155',
    scheme: id.fields.scheme,
    address: formatEip55Address(raw),
    raw,
    extras: {},
  };
}
