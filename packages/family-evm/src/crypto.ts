import { keccak_256 } from '@noble/hashes/sha3.js';
import { AddressError } from '@zkpay/core';

const textEncoder = new TextEncoder();

export const ZERO_ADDRESS_20 = new Uint8Array(20);
export const ZERO_ADDRESS_HEX = '0x0000000000000000000000000000000000000000';
export const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11';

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

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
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

/** Formats 20 address bytes into EIP-55 mixed-case checksum hex. */
export function formatEip55Address(bytes20: Uint8Array): string {
  if (bytes20.length !== 20) {
    throw new AddressError(
      'ADDRESS_SHAPE',
      `EVM address must be exactly 20 bytes (got ${String(bytes20.length)})`,
    );
  }
  const lower = bytesToHex(bytes20, false);
  const hashHex = bytesToHex(keccak_256(textEncoder.encode(lower)), false);
  let out = '0x';
  for (let i = 0; i < 40; i += 1) {
    const ch = lower[i] ?? '';
    const nibble = Number.parseInt(hashHex[i] ?? '0', 16);
    out += nibble >= 8 ? ch.toUpperCase() : ch;
  }
  return out;
}

/**
 * Parses an EVM address string into 20 raw bytes (`SDK-03`):
 * - Non-`0x`+40-hex -> `AddressError('ADDRESS_SHAPE')`
 * - Mixed-case with bad EIP-55 checksum -> `AddressError('ADDRESS_CHECKSUM')`
 * - Zero address (`0x0000...0000`) -> `AddressError('ADDRESS_ZERO')`
 */
export function parseEip55Address(text: string): Uint8Array {
  if (!/^0x[0-9a-fA-F]{40}$/.test(text)) {
    throw new AddressError(
      'ADDRESS_SHAPE',
      `Invalid EVM address "${text}" (expected 0x followed by 40 hex characters)`,
    );
  }
  const body = text.slice(2);
  const isAllLower = body === body.toLowerCase();
  const isAllUpper = body === body.toUpperCase();
  const bytes = hexToBytes(body);
  if (!isAllLower && !isAllUpper) {
    const expected = formatEip55Address(bytes);
    if (text !== expected) {
      throw new AddressError(
        'ADDRESS_CHECKSUM',
        `Invalid EIP-55 checksum for "${text}" (expected "${expected}")`,
      );
    }
  }
  if (isAllZero(bytes)) {
    throw new AddressError('ADDRESS_ZERO', 'Zero EVM address (0x0000...0000) is forbidden');
  }
  return bytes;
}

/** Pure-JS CREATE2 derivation (`keccak256(0xff || deployer || salt || initcodeHash)[12..]`). */
export function computeCreate2Address(
  deployer20: Uint8Array,
  salt32: Uint8Array,
  initcodeHash32: Uint8Array,
): Uint8Array {
  if (deployer20.length !== 20 || salt32.length !== 32 || initcodeHash32.length !== 32) {
    throw new RangeError('CREATE2 expects 20-byte deployer, 32-byte salt, and 32-byte initcodeHash');
  }
  const preimage = new Uint8Array(85);
  preimage[0] = 0xff;
  preimage.set(deployer20, 1);
  preimage.set(salt32, 21);
  preimage.set(initcodeHash32, 53);
  return keccak_256(preimage).slice(12);
}

/** Encodes `balanceOf(address)` (`0x70a08231`) calldata for an ERC-20 read without `viem`. */
export function encodeBalanceOfCalldata(owner20: Uint8Array): Uint8Array {
  const out = new Uint8Array(36);
  out[0] = 0x70;
  out[1] = 0xa0;
  out[2] = 0x82;
  out[3] = 0x31;
  out.set(owner20, 16);
  return out;
}

/** Encodes `getEthBalance(address)` (`0x4d2301cc`) on Multicall3. */
export function encodeGetEthBalanceCalldata(owner20: Uint8Array): Uint8Array {
  const out = new Uint8Array(36);
  out[0] = 0x4d;
  out[1] = 0x23;
  out[2] = 0x01;
  out[3] = 0xcc;
  out.set(owner20, 16);
  return out;
}

function encodeUint256Word(value: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let v = value;
  for (let i = 31; i >= 0 && v > 0n; i -= 1) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

export function decodeUint256Word(bytes: Uint8Array, offset = 0): bigint {
  let value = 0n;
  for (let i = 0; i < 32; i += 1) {
    value = (value << 8n) | BigInt(bytes[offset + i] ?? 0);
  }
  return value;
}

export interface Multicall3Call {
  readonly target20: Uint8Array;
  readonly allowFailure: boolean;
  readonly callData: Uint8Array;
}

export interface Multicall3Result {
  readonly success: boolean;
  readonly returnData: Uint8Array;
}

/**
 * Pure-JS ABI encoder for Multicall3 `aggregate3((address,bool,bytes)[])` (`0x82ad56cb`).
 */
export function encodeMulticall3Aggregate3(calls: readonly Multicall3Call[]): Uint8Array {
  // Selector 0x82ad56cb + head offset (0x20) + array length + per-tuple relative offsets + tuple bodies
  const encodedTuples: Uint8Array[] = calls.map((call) => {
    const paddedLen = Math.ceil(call.callData.length / 32) * 32;
    const body = new Uint8Array(32 * 4 + paddedLen);
    body.set(call.target20, 12); // word 0: address
    body[63] = call.allowFailure ? 1 : 0; // word 1: bool
    body[95] = 0x60; // word 2: bytes offset = 96
    body.set(encodeUint256Word(BigInt(call.callData.length)), 96); // word 3: bytes length
    body.set(call.callData, 128);
    return body;
  });

  const offsetsSize = calls.length * 32;
  const offsets: Uint8Array[] = [];
  let cursor = offsetsSize;
  for (const tuple of encodedTuples) {
    offsets.push(encodeUint256Word(BigInt(cursor)));
    cursor += tuple.length;
  }

  return concatBytes([
    new Uint8Array([0x82, 0xad, 0x56, 0xcb]),
    encodeUint256Word(32n),
    encodeUint256Word(BigInt(calls.length)),
    ...offsets,
    ...encodedTuples,
  ]);
}

/**
 * Pure-JS ABI decoder for Multicall3 `aggregate3` return value `(bool success, bytes returnData)[]`.
 */
export function decodeMulticall3Aggregate3(output: Uint8Array): Multicall3Result[] {
  if (output.length < 64) {
    throw new Error(`Multicall3 return data too short (${String(output.length)} bytes)`);
  }
  const arrayOffset = Number(decodeUint256Word(output, 0));
  const length = Number(decodeUint256Word(output, arrayOffset));
  const itemsStart = arrayOffset + 32;
  const results: Multicall3Result[] = [];

  for (let i = 0; i < length; i += 1) {
    const relOffset = Number(decodeUint256Word(output, itemsStart + i * 32));
    const tupleStart = itemsStart + relOffset;
    const success = decodeUint256Word(output, tupleStart) !== 0n;
    const dataRelOffset = Number(decodeUint256Word(output, tupleStart + 32));
    const dataLenPos = tupleStart + dataRelOffset;
    const dataLen = Number(decodeUint256Word(output, dataLenPos));
    const returnData = output.slice(dataLenPos + 32, dataLenPos + 32 + dataLen);
    results.push({ success, returnData });
  }

  return results;
}

/**
 * Builds the 38-byte Paris-compatible EVM probe runtime for `checkDestination` (`D-111`):
 * Sends 1 wei with all remaining gas to `destination20` and returns `0x01` if `CALL` succeeded,
 * or `0x00` if `CALL` reverted.
 *
 * Returning explicit `0x01` / `0x00` (rather than `STOP` vs `REVERT`) ensures an RPC that
 * silently ignores `stateOverride` (returning empty `0x`) is classified as `unchecked: 'reader-failed'`
 * rather than falsely accepting a rejecting contract.
 */
export function buildNativeDestinationProbeCode(destination20: Uint8Array): Uint8Array {
  if (destination20.length !== 20) {
    throw new RangeError('destination20 must be 20 bytes');
  }
  return concatBytes([
    // PUSH1 0, DUP1, DUP1, DUP1, PUSH1 1, PUSH20 <dest20>
    new Uint8Array([0x60, 0x00, 0x80, 0x80, 0x80, 0x60, 0x01, 0x73]),
    destination20,
    // GAS, CALL, PUSH1 0, MSTORE8, PUSH1 1, PUSH1 0, RETURN
    new Uint8Array([0x5a, 0xf1, 0x60, 0x00, 0x53, 0x60, 0x01, 0x60, 0x00, 0xf3]),
  ]);
}
