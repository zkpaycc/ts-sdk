import type { Eip155Reader } from '@zkpay/core';
import { concatBytes, hexToBytes } from '@zkpay/core/bytes';
import { TransportError } from '../errors.js';
import { WORD_LENGTH, decodeUint256, encodeUint256 } from './uint256.js';

export const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11';
const AGGREGATE3_SELECTOR = hexToBytes('0x82ad56cb');
const TRUE = encodeUint256(1);

export interface ContractCall {
  readonly target: Uint8Array;
  readonly data: Uint8Array;
}

export interface CallResult {
  readonly success: boolean;
  readonly returnData: Uint8Array;
}

const presence = new WeakMap<Eip155Reader, Promise<boolean>>();

/** Asks each reader only once. */
export function hasMulticall3(reader: Eip155Reader): Promise<boolean> {
  const known = presence.get(reader);
  if (known !== undefined) return known;
  const found = reader.getCode(MULTICALL3_ADDRESS).then((code) => code.length > 0);
  presence.set(reader, found);
  found.catch(() => presence.delete(reader));
  return found;
}

/** Runs the calls one after the other on the same state. One that fails does not stop the rest. */
export async function callInOrder(
  reader: Eip155Reader,
  calls: readonly ContractCall[],
  gas?: bigint,
): Promise<readonly CallResult[]> {
  const output = await reader.call({
    to: MULTICALL3_ADDRESS,
    data: encodeAggregate3(calls),
    ...(gas === undefined ? {} : { gas }),
  });
  return decodeAggregate3(output, calls.length);
}

/** Each call is the ABI tuple `(address target, bool allowFailure, bytes callData)`. */
function encodeCall({ target, data }: ContractCall): Uint8Array {
  const paddedLength = Math.ceil(data.length / WORD_LENGTH) * WORD_LENGTH;
  return concatBytes([
    new Uint8Array(WORD_LENGTH - target.length),
    target,
    TRUE,
    encodeUint256(3 * WORD_LENGTH),
    encodeUint256(data.length),
    data,
    new Uint8Array(paddedLength - data.length),
  ]);
}

function encodeAggregate3(calls: readonly ContractCall[]): Uint8Array {
  const tuples = calls.map(encodeCall);
  let position = calls.length * WORD_LENGTH;
  const positions = tuples.map((tuple) => {
    const word = encodeUint256(position);
    position += tuple.length;
    return word;
  });
  return concatBytes([
    AGGREGATE3_SELECTOR,
    encodeUint256(WORD_LENGTH),
    encodeUint256(calls.length),
    ...positions,
    ...tuples,
  ]);
}

/** The answer is the ABI array `(bool success, bytes returnData)[]`. */
function decodeAggregate3(output: Uint8Array, count: number): CallResult[] {
  const numberAt = (position: number): number => Number(decodeUint256(output, position));
  const array = numberAt(0);
  if (output.length < 2 * WORD_LENGTH || numberAt(array) !== count) {
    throw new TransportError(`Multicall3 did not answer all ${String(count)} calls`);
  }
  const items = array + WORD_LENGTH;
  return Array.from({ length: count }, (_, index) => {
    const tuple = items + numberAt(items + index * WORD_LENGTH);
    const bytes = tuple + numberAt(tuple + WORD_LENGTH);
    const start = bytes + WORD_LENGTH;
    return {
      success: numberAt(tuple) !== 0,
      returnData: output.slice(start, start + numberAt(bytes)),
    };
  });
}
