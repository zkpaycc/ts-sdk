import { AmountError } from './errors.js';

/** `9999-12-31T23:59:59Z` */
export const MAX_RFC3339_EPOCH_SECONDS = 253_402_300_799n;

const DECIMAL_RE = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

export function parseDecimalUnits(value: string, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0) {
    throw new AmountError(`decimals must be a non-negative integer, got ${String(decimals)}`);
  }
  if (typeof value !== 'string' || !DECIMAL_RE.test(value)) {
    throw new AmountError(
      `Invalid decimal amount ${JSON.stringify(value)}. Pass a plain non-negative string like "25.00" with no commas, signs, or whitespace`,
    );
  }
  const [whole = '0', fraction = ''] = value.split('.');
  if (fraction.length > decimals) {
    throw new AmountError(
      `Amount supports at most ${String(decimals)} decimal places, got ${String(fraction.length)}`,
    );
  }
  return BigInt(`${whole}${fraction.padEnd(decimals, '0')}`);
}

export function formatDecimalUnits(
  amount: bigint,
  decimals: number,
  options: { readonly minFractionDigits?: number } = {},
): string {
  if (!Number.isInteger(decimals) || decimals < 0) {
    throw new AmountError(`decimals must be a non-negative integer, got ${String(decimals)}`);
  }
  if (amount < 0n) {
    throw new AmountError(`Amount ${String(amount)} must not be negative`);
  }
  if (decimals === 0) return amount.toString(10);
  const digits = amount.toString(10).padStart(decimals + 1, '0');
  const whole = digits.slice(0, -decimals);
  const fraction = digits.slice(-decimals);
  const minFraction = Math.max(0, Math.min(options.minFractionDigits ?? 0, decimals));
  const trimmed = fraction.replace(/0+$/, '').padEnd(minFraction, '0');
  return trimmed === '' ? whole : `${whole}.${trimmed}`;
}
