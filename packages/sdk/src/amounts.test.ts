import { describe, expect, it } from 'vitest';
import { toAtomicAmount, type AmountInput } from './amounts.js';
import { AmountError } from './errors.js';

const LARGEST = 2n ** 256n - 1n;

describe('toAtomicAmount', () => {
  it.each<[AmountInput, bigint]>([
    ['1', 1n],
    ['25000000', 25_000_000n],
    ['25000000000000000000', 25_000_000_000_000_000_000n],
    [25_000_000n, 25_000_000n],
    [LARGEST.toString(), LARGEST],
  ])('reads %s without converting it', (amount, atomic) => {
    expect(toAtomicAmount(amount)).toBe(atomic);
  });

  it.each<AmountInput>([
    '25.00',
    '25.',
    '.5',
    '-1',
    '+1',
    '0',
    '007',
    '1,000',
    '1e6',
    '0x10',
    ' 25',
    '25\n',
    '',
    0n,
    -1n,
    LARGEST + 1n,
    (LARGEST + 1n).toString(),
  ])('refuses "%s" and explains the unit', (amount) => {
    expect(() => toAtomicAmount(amount)).toThrow(AmountError);
    expect(() => toAtomicAmount(amount)).toThrow("25 USDC on Base is '25000000'");
  });

  it('refuses a JavaScript number, which can lose digits', () => {
    expect(() => toAtomicAmount(25_000_000 as unknown as string)).toThrow(
      'Invalid amount 25000000. Use a whole number',
    );
  });
});
