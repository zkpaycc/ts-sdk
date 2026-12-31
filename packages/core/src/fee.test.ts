import { describe, expect, it } from 'vitest';
import { PROTOCOL_FEE_BPS, PROTOCOL_FEE_BPS_DENOMINATOR, computeProtocolFee } from './fee.js';

const MAX_UINT256 = (1n << 256n) - 1n;

describe('computeProtocolFee', () => {
  it('exposes the 0.5% protocol fee rate', () => {
    expect(PROTOCOL_FEE_BPS).toBe(50n);
    expect(PROTOCOL_FEE_BPS_DENOMINATOR).toBe(10_000n);
  });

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
    expect(computeProtocolFee(amount)).toEqual({ merchant, fee });
  });

  it('refuses a negative amount', () => {
    expect(() => computeProtocolFee(-1n)).toThrow(RangeError);
  });
});
