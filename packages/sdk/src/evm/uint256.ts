import { concatBytes, decodeMinimalUint, encodeMinimalUint } from '@zkpay/core/bytes';

export const WORD_LENGTH = 32;

export function encodeUint256(value: bigint | number): Uint8Array {
  const digits = encodeMinimalUint(BigInt(value));
  return concatBytes([new Uint8Array(WORD_LENGTH - digits.length), digits]);
}

export function decodeUint256(bytes: Uint8Array, offset = 0): bigint {
  return decodeMinimalUint(bytes.subarray(offset, offset + WORD_LENGTH));
}
