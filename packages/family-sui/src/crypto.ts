import { blake2b } from '@noble/hashes/blake2.js';
import { base58, base64 } from '@scure/base';
import { AddressError } from '@zkpay/core';

const textDecoder = new TextDecoder('utf-8', { fatal: true });

export const SUI_NATIVE_COIN_TYPE = '0x2::sui::SUI' as const;
export const SUI_NATIVE_COIN_TYPE_LONG =
  '0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI' as const;

// HashingIntentScope::ChildObjectId = 0xf0
const CHILD_OBJECT_ID_SCOPE = new Uint8Array([0xf0]);
// BCS u64 little-endian length of the BCS-serialized 64-byte vector<u8> key (1-byte ULEB 0x40 + 64 bytes = 65)
const KEY_BCS_LEN_U64_LE = new Uint8Array([65, 0, 0, 0, 0, 0, 0, 0]);
// BCS ULEB128 length prefix for 64-byte vector<u8>
const VECTOR_64_PREFIX = new Uint8Array([0x40]);
// Exact BCS serialization of TypeTag::Struct(0x2::derived_object::DerivedObjectKey<vector<u8>>)
// Verified byte-for-byte against @mysten/sui@3.2.0 bcs.TypeTag.serialize(...)
const DERIVED_OBJECT_KEY_VECTOR_U8_TAG_BCS = hexToBytes(
  '0700000000000000000000000000000000000000000000000000000000000000020e646572697665645f6f626a65637410446572697665644f626a6563744b6579010601',
);

const SUI_ADDRESS_BYTES = 32;
const REGISTRY_CONTENT_BYTES = 2 * SUI_ADDRESS_BYTES;

const MOVE_BINARY_MAGIC = new Uint8Array([0xa1, 0x1c, 0xeb, 0x0b]);
const TABLE_MODULE_HANDLES = 0x01;
const TABLE_ADDRESS_IDENTIFIERS = 0x08;

export function bytesToHex(bytes: Uint8Array, prefix = true): string {
  let out = prefix ? '0x' : '';
  for (const b of bytes) {
    out += b.toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') || hex.startsWith('0X') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new RangeError(`Invalid hex string: "${hex}"`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function isAllZero(bytes: Uint8Array): boolean {
  for (const b of bytes) {
    if (b !== 0) return false;
  }
  return true;
}

export function decodeBase64Bytes(text: string): Uint8Array {
  return base64.decode(text);
}

/**
 * Formats 32 raw bytes as a canonical 66-character lowercase Sui address (`0x` + 64 hex chars).
 */
export function formatSuiAddress(bytes32: Uint8Array): string {
  if (bytes32.length !== 32) {
    throw new AddressError(
      'ADDRESS_SHAPE',
      `Sui address must be exactly 32 bytes (got ${String(bytes32.length)})`,
    );
  }
  return bytesToHex(bytes32, true);
}

/**
 * Parses a Sui address (`0x` + 1..64 hex chars, left-padded to 32 bytes).
 * Rejects bad syntax with `ADDRESS_SHAPE` and all-zero addresses (`0x0`) with `ADDRESS_ZERO`.
 */
export function parseSuiAddress(text: string): Uint8Array {
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(text)) {
    throw new AddressError(
      'ADDRESS_SHAPE',
      `Invalid Sui address "${text}" (expected 0x followed by 1 to 64 hex characters)`,
    );
  }
  const padded = text.slice(2).toLowerCase().padStart(64, '0');
  const bytes = hexToBytes(padded);
  if (isAllZero(bytes)) {
    throw new AddressError('ADDRESS_ZERO', 'Zero Sui address (0x0) is forbidden');
  }
  return bytes;
}

/** Normalizes any valid Sui address or object ID to `0x` + 64 lowercase hex characters. */
export function normalizeSuiAddress(text: string): string {
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(text)) {
    throw new AddressError(
      'ADDRESS_SHAPE',
      `Invalid Sui address "${text}" (expected 0x followed by 1 to 64 hex characters)`,
    );
  }
  return `0x${text.slice(2).toLowerCase().padStart(64, '0')}`;
}

/**
 * Pure-JS `sui/1` derived-object deposit address computation (`04-contracts/sui.md`, `D-174`).
 * Uses Blake2b-256 directly over `@noble/hashes` with zero `@mysten/sui` dependency.
 */
export function deriveSuiDepositRaw(
  registryId32: Uint8Array,
  destination32: Uint8Array,
  digest32: Uint8Array,
): Uint8Array {
  if (registryId32.length !== 32 || destination32.length !== 32 || digest32.length !== 32) {
    throw new RangeError('registryId32, destination32, and digest32 must each be 32 bytes');
  }
  const hash = blake2b.create({ dkLen: 32 });
  hash.update(CHILD_OBJECT_ID_SCOPE);
  hash.update(registryId32);
  hash.update(KEY_BCS_LEN_U64_LE);
  hash.update(VECTOR_64_PREFIX);
  hash.update(destination32);
  hash.update(digest32);
  hash.update(DERIVED_OBJECT_KEY_VECTOR_U8_TAG_BCS);
  return hash.digest();
}

/**
 * Reads `treasury` from the BCS contents of a `Registry { id: UID, treasury: address }`.
 * Throws when the contents are missing, have another length, or carry another object ID.
 */
export function decodeRegistryTreasury(
  contents: Uint8Array | undefined,
  registryId32: Uint8Array,
): Uint8Array {
  if (contents?.length !== REGISTRY_CONTENT_BYTES) {
    throw new RangeError(
      `Registry contents must be ${String(REGISTRY_CONTENT_BYTES)} bytes (got ${String(contents?.length)})`,
    );
  }
  if (!bytesEqual(contents.slice(0, SUI_ADDRESS_BYTES), registryId32)) {
    throw new RangeError('Registry contents carry another object ID');
  }
  return contents.slice(SUI_ADDRESS_BYTES);
}

/**
 * Converts a Sui chain identifier returned by GraphQL (`Base58` 32-byte genesis checkpoint digest)
 * or gRPC (`8-hex` chain identifier) into the 4-byte `sui` `networkRef` (`04-contracts/sui.md`).
 */
export function chainIdentifierToNetworkRef(chainIdentifier: string): Uint8Array {
  const trimmed = chainIdentifier.trim();
  const hexMatch = /^(?:0x)?([0-9a-fA-F]{8})$/.exec(trimmed);
  if (hexMatch?.[1] !== undefined) {
    return hexToBytes(hexMatch[1]);
  }
  const decoded = base58.decode(trimmed);
  if (decoded.length < 4) {
    throw new RangeError(`Invalid Sui chainIdentifier "${chainIdentifier}"`);
  }
  return decoded.slice(0, 4);
}

/**
 * Formats the first 16 bytes of a 32-byte payment ID digest into the deterministic lowercase UUID
 * (`8-4-4-4-12` hex) used as the `sui:pay` `nonce` (`06-sdk.md`).
 */
export function formatSuiPayNonce(digest32: Uint8Array): string {
  if (digest32.length < 16) {
    throw new RangeError('digest must be at least 16 bytes');
  }
  const h = bytesToHex(digest32.slice(0, 16), false);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** Decodes an optional Sui UTF-8 coin-type asset term (`0x2::sui::SUI` when omitted). */
export function decodeSuiAssetCoinType(assetTerm: Uint8Array | undefined): string {
  if (assetTerm === undefined) {
    return SUI_NATIVE_COIN_TYPE;
  }
  return textDecoder.decode(assetTerm);
}

function readUleb128(buf: Uint8Array, start: number): { readonly value: number; readonly next: number } {
  let value = 0;
  let shift = 0;
  let pos = start;
  for (let i = 0; i < 5; i += 1) {
    const byte = buf[pos];
    if (byte === undefined) {
      throw new RangeError('Truncated ULEB128 in Move bytecode');
    }
    pos += 1;
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value, next: pos };
    }
    shift += 7;
  }
  throw new RangeError('Malformed ULEB128 in Move bytecode');
}

/**
 * Parses a compiled Move module binary (format v6/v7) and substitutes ONLY the module's own
 * `ADDRESS_IDENTIFIERS[self_addr_idx]` 32-byte slot (asserted to be `0x0000...0000` in the
 * committed artifact) with `publishedPackageId32` (`04-contracts/sui.md` "Immutable publish and the anchor check").
 *
 * Unlike naive byte-replace, this never touches `constant_pool` entries (such as the `@0x0` that
 * `create_registry` compares against) or framework address identifiers (`0x1`, `0x2`).
 */
export function patchMoveModuleSelfAddress(
  committedModule: Uint8Array,
  publishedPackageId32: Uint8Array,
): Uint8Array {
  if (publishedPackageId32.length !== 32) {
    throw new RangeError('publishedPackageId32 must be 32 bytes');
  }
  if (committedModule.length < 12 || !bytesEqual(committedModule.slice(0, 4), MOVE_BINARY_MAGIC)) {
    throw new RangeError('Invalid Move binary magic header');
  }

  let pos = 8; // skip 4-byte magic + 4-byte little-endian version
  const tc = readUleb128(committedModule, pos);
  pos = tc.next;

  interface TableEntry {
    readonly kind: number;
    readonly offset: number;
    readonly len: number;
  }
  const tables: TableEntry[] = [];
  for (let i = 0; i < tc.value; i += 1) {
    const kind = committedModule[pos];
    if (kind === undefined) throw new RangeError('Truncated Move table directory');
    pos += 1;
    const off = readUleb128(committedModule, pos);
    pos = off.next;
    const len = readUleb128(committedModule, pos);
    pos = len.next;
    tables.push({ kind, offset: off.value, len: len.value });
  }

  const tableDataStart = pos;
  let maxTableEnd = tableDataStart;
  for (const t of tables) {
    const end = tableDataStart + t.offset + t.len;
    if (end > maxTableEnd) maxTableEnd = end;
  }

  // self_module_handle_idx sits immediately after the table data section
  const selfModIdx = readUleb128(committedModule, maxTableEnd).value;
  const modTable = tables.find((t) => t.kind === TABLE_MODULE_HANDLES);
  const addrTable = tables.find((t) => t.kind === TABLE_ADDRESS_IDENTIFIERS);
  if (modTable === undefined || addrTable === undefined) {
    throw new RangeError('Move binary missing MODULE_HANDLES or ADDRESS_IDENTIFIERS table');
  }

  // Walk MODULE_HANDLES to locate selfModIdx -> (addrIdx, nameIdx)
  let modPos = tableDataStart + modTable.offset;
  const modEnd = modPos + modTable.len;
  let selfAddrIdx: number | undefined;
  let idx = 0;
  while (modPos < modEnd) {
    const addrIdx = readUleb128(committedModule, modPos);
    modPos = addrIdx.next;
    const nameIdx = readUleb128(committedModule, modPos);
    modPos = nameIdx.next;
    if (idx === selfModIdx) {
      selfAddrIdx = addrIdx.value;
      break;
    }
    idx += 1;
  }
  if (selfAddrIdx === undefined) {
    throw new RangeError(`self_module_handle_idx ${String(selfModIdx)} out of bounds`);
  }

  const addrSlotOffset = tableDataStart + addrTable.offset + selfAddrIdx * 32;
  if (addrSlotOffset + 32 > tableDataStart + addrTable.offset + addrTable.len) {
    throw new RangeError(`self_addr_idx ${String(selfAddrIdx)} out of bounds in ADDRESS_IDENTIFIERS`);
  }

  const existingSelfAddr = committedModule.slice(addrSlotOffset, addrSlotOffset + 32);
  if (!isAllZero(existingSelfAddr)) {
    throw new RangeError('Committed Move artifact self address slot is not 0x0');
  }

  const patched = committedModule.slice();
  patched.set(publishedPackageId32, addrSlotOffset);
  return patched;
}
