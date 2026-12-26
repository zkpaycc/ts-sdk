import { describe, expect, it } from 'vitest';
import { computeFee } from './fee.js';

const MAX_UINT256 = (1n << 256n) - 1n;

describe('computeFee', () => {
  it.each([
    [0n, 0n, 0n],
    [1n, 0n, 0n],
    [2n, 1n, 1n],
    [199n, 198n, 1n],
    [200n, 199n, 1n],
    [201n, 199n, 2n],
    [1_000_000n, 995_000n, 5_000n],
    [100_000_001n, 99_500_000n, 500_001n],
    [MAX_UINT256, MAX_UINT256 - MAX_UINT256 / 200n - 1n, MAX_UINT256 / 200n + 1n],
  ])('splits %d into %d for the merchant and a fee of %d', (amount, merchant, fee) => {
    expect(computeFee(amount)).toEqual({ merchant, fee });
  });

  it('refuses a negative amount', () => {
    expect(() => computeFee(-1n)).toThrow(RangeError);
  });
});
