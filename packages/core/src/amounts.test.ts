import { describe, expect, it } from 'vitest';
import {
  MAX_RFC3339_EPOCH_SECONDS,
  formatDecimalUnits,
  parseDecimalUnits,
} from './amounts.js';

describe('MAX_RFC3339_EPOCH_SECONDS', () => {
  it('matches 9999-12-31T23:59:59Z', () => {
    expect(MAX_RFC3339_EPOCH_SECONDS).toBe(253_402_300_799n);
  });
});

describe('parseDecimalUnits', () => {
  it('scales plain non-negative decimals exactly', () => {
    expect(parseDecimalUnits('0', 6)).toBe(0n);
    expect(parseDecimalUnits('25', 6)).toBe(25_000_000n);
    expect(parseDecimalUnits('25.05', 6)).toBe(25_050_000n);
    expect(parseDecimalUnits('1.234567890123456789', 18)).toBe(1_234_567_890_123_456_789n);
  });

  it.each(['', '-1', '+1', '1.', '.5', '01', '1,000', ' 1', '1e6', '1.1234567'])(
    'rejects %j for 6 decimals',
    (value) => {
      expect(() => parseDecimalUnits(value, 6)).toThrow();
    },
  );
});

describe('formatDecimalUnits', () => {
  it('formats base units with optional minFractionDigits', () => {
    expect(formatDecimalUnits(0n, 6)).toBe('0');
    expect(formatDecimalUnits(25_000_000n, 6)).toBe('25');
    expect(formatDecimalUnits(25_000_000n, 6, { minFractionDigits: 2 })).toBe('25.00');
    expect(formatDecimalUnits(25_050_000n, 6)).toBe('25.05');
    expect(formatDecimalUnits(5n, 0)).toBe('5');
  });

  it('rejects negative amounts and invalid decimals', () => {
    expect(() => formatDecimalUnits(-1n, 6)).toThrow();
    expect(() => formatDecimalUnits(1n, -1)).toThrow();
  });
});
