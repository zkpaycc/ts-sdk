import { AmountError } from './errors.js';

/** A whole number of the asset's smallest unit, as digits or a `bigint`: `'25000000'` is 25 USDC on Base. */
export type AmountInput = string | bigint;

const WHOLE_NUMBER_RE = /^[1-9][0-9]*$/;
const MAX_AMOUNT = 2n ** 256n - 1n;
const UNIT_HELP =
  "a whole number in the asset's smallest unit, as a string or bigint. 25 USDC on Base is '25000000', because USDC has 6 decimals there";

/** Reads an amount without converting it. A JavaScript number is refused, because it can lose digits. */
export function toAtomicAmount(amount: AmountInput): bigint {
  const isDigits = typeof amount === 'string' && WHOLE_NUMBER_RE.test(amount);
  if (typeof amount !== 'bigint' && !isDigits) {
    throw new AmountError(`Invalid amount ${JSON.stringify(amount)}. Use ${UNIT_HELP}`);
  }
  const atomic = BigInt(amount);
  if (atomic <= 0n || atomic > MAX_AMOUNT) {
    throw new AmountError(`Amount ${String(atomic)} is out of range. Use ${UNIT_HELP}`);
  }
  return atomic;
}

/** Encodes a positive `bigint` as minimal big-endian unsigned bytes for ID term `0x02` (`amount`). */
export function encodeMinimalBigUint(value: bigint): Uint8Array {
  if (value <= 0n) {
    throw new AmountError('Term uint must be positive');
  }
  const bytes: number[] = [];
  let v = value;
  while (v > 0n) {
    bytes.push(Number(v & 0xffn));
    v >>= 8n;
  }
  bytes.reverse();
  return new Uint8Array(bytes);
}
