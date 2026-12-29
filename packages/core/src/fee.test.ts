import { describe, expect, it } from 'vitest';
import { PROTOCOL_FEE_BPS, PROTOCOL_FEE_BPS_DENOMINATOR, computeProtocolFee } from './fee.js';

describe('computeProtocolFee', () => {
  it('exposes the 0.5% protocol fee rate', () => {
    expect(PROTOCOL_FEE_BPS).toBe(50n);
    expect(PROTOCOL_FEE_BPS_DENOMINATOR).toBe(10_000n);
  });

  it('leaves 0 and 1 in the deposit', () => {
    expect(computeProtocolFee(0n)).toEqual({ merchant: 0n, fee: 0n });
    expect(computeProtocolFee(1n)).toEqual({ merchant: 0n, fee: 0n });
  });

  it('rounds the 0.5% fee up and preserves the total', () => {
    expect(computeProtocolFee(2n)).toEqual({ merchant: 1n, fee: 1n });
    expect(computeProtocolFee(200n)).toEqual({ merchant: 199n, fee: 1n });
    expect(computeProtocolFee(201n)).toEqual({ merchant: 199n, fee: 2n });
    expect(computeProtocolFee(10_000_000n)).toEqual({ merchant: 9_950_000n, fee: 50_000n });
  });

  it('rejects negative amounts', () => {
    expect(() => computeProtocolFee(-1n)).toThrow(RangeError);
  });
});
