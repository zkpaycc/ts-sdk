import { AmountError } from './errors.js';

export type AmountInput = string | bigint;

const DECIMAL_RE = /^[0-9]+(?:\.[0-9]+)?$/;

/**
 * Parses an amount into atomic `bigint` units with zero floating-point conversion (`SDK-09`).
 * - `bigint`: must be strictly positive (`>= 1n`).
 * - `string`: exact decimal in asset units; requires `decimals`; rejects whitespace, signs,
 *   commas, exponents, leading/trailing dots, and excess fractional digits.
 * - `number` (or anything else): rejected at runtime and at the type level.
 */
export function parseAmount(amount: AmountInput, decimals?: number): bigint {
  if (typeof amount === 'bigint') {
    if (amount <= 0n) {
      throw new AmountError('Amount must be greater than zero');
    }
    return amount;
  }

  if (typeof amount !== 'string') {
    throw new AmountError(
      'Amount must be a decimal string or bigint of atomic units (JS number is never accepted)',
    );
  }

  if (decimals === undefined || !Number.isInteger(decimals) || decimals < 0 || decimals > 38) {
    throw new AmountError(
      'Decimal string amount requires integer decimals (pass bigint atomic units or provide asset decimals)',
    );
  }

  if (!DECIMAL_RE.test(amount)) {
    throw new AmountError(
      `Invalid decimal amount "${amount}" (signs, commas, whitespace, and exponents are disallowed)`,
    );
  }

  const dotIdx = amount.indexOf('.');
  const intPart = dotIdx === -1 ? amount : amount.slice(0, dotIdx);
  const fracPart = dotIdx === -1 ? '' : amount.slice(dotIdx + 1);

  if (fracPart.length > decimals) {
    throw new AmountError(
      `Amount "${amount}" has ${String(fracPart.length)} fractional digits, exceeding asset precision (${String(decimals)})`,
    );
  }

  const paddedFrac = fracPart.padEnd(decimals, '0');
  const atomic = BigInt(`${intPart}${paddedFrac}`);
  if (atomic <= 0n) {
    throw new AmountError('Amount must be greater than zero');
  }
  return atomic;
}

/** Formats atomic `bigint` units as an exact decimal string without floats. */
export function formatAmount(atomic: bigint, decimals: number): string {
  if (atomic < 0n) {
    throw new AmountError('Cannot format negative atomic amount');
  }
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 38) {
    throw new AmountError(`Invalid decimals: ${String(decimals)}`);
  }
  const s = atomic.toString(10);
  if (decimals === 0) {
    return s;
  }
  const padded = s.padStart(decimals + 1, '0');
  const whole = padded.slice(0, padded.length - decimals);
  const frac = padded.slice(padded.length - decimals).replace(/0+$/, '');
  return frac.length > 0 ? `${whole}.${frac}` : whole;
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
