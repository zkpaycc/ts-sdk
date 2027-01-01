import { describe, expect, it } from 'vitest';
import { formatAssetAmount, parseAssetAmount } from './amounts.js';
import { isDetectedInFull, isPaid } from './payment-status.js';

describe('parseAssetAmount', () => {
  it('converts decimal strings using network-specific registry decimals', () => {
    expect(parseAssetAmount('10', 'base', 'USDC')).toBe('10000000');
    expect(parseAssetAmount('25.50', 'base-sepolia', 'USDC')).toBe('25500000');
    expect(parseAssetAmount('10', 'bnb', 'USDC')).toBe('10000000000000000000');
    expect(parseAssetAmount('0.05', 'ethereum', 'ETH')).toBe('50000000000000000');
    expect(parseAssetAmount('1.25', 'solana-devnet', 'SOL')).toBe('1250000000');
    expect(parseAssetAmount('0.5', 'sui-testnet', 'SUI')).toBe('500000000');
  });

  it('rejects floats, commas, signs, zero, whitespace, and excess precision', () => {
    expect(() => parseAssetAmount(10 as unknown as string, 'base', 'USDC')).toThrow();
    expect(() => parseAssetAmount('1,000.00', 'base', 'USDC')).toThrow();
    expect(() => parseAssetAmount('-5', 'base', 'USDC')).toThrow();
    expect(() => parseAssetAmount('0', 'base', 'USDC')).toThrow();
    expect(() => parseAssetAmount('0.00', 'base', 'USDC')).toThrow();
    expect(() => parseAssetAmount(' 10', 'base', 'USDC')).toThrow();
    expect(() => parseAssetAmount('1.1234567', 'base', 'USDC')).toThrow();
  });

  it.each([
    ['0.00', 'must be greater than zero'],
    [`1${'0'.repeat(80)}`, 'is too large'],
  ])('says why it refuses %s', (amount, reason) => {
    expect(() => parseAssetAmount(amount, 'base', 'USDC')).toThrow(reason);
  });

  it.each([
    'UNKNOWN',
    'eip155:84532/erc20:0x036CbD53842c5426634e7929541eC2318f3dCF7e',
  ])('names the assets of the network instead of %s', (asset) => {
    expect(() => parseAssetAmount('10', 'base', asset)).toThrow(
      `Unknown asset "${asset}" on Base. Use one of: USDC, ETH`,
    );
  });
});

describe('formatAssetAmount', () => {
  it('formats smallest units cleanly for stablecoins and native assets', () => {
    expect(formatAssetAmount('10000000', 'base', 'USDC')).toBe('10.00');
    expect(formatAssetAmount(25_501_234n, 'base-sepolia', 'USDC')).toBe('25.501234');
    expect(formatAssetAmount('10000000000000000000', 'bnb', 'USDC')).toBe('10.00');
    expect(formatAssetAmount('50000000000000000', 'ethereum', 'ETH')).toBe('0.05');
    expect(formatAssetAmount('0', 'base', 'USDC')).toBe('0.00');
    expect(formatAssetAmount('0', 'ethereum', 'ETH')).toBe('0');
    expect(
      formatAssetAmount(
        '5000000',
        'base-sepolia',
        'eip155:84532/erc20:0x036CbD53842c5426634e7929541eC2318f3dCF7e',
      ),
    ).toBe('5.00');
  });

  it('rejects invalid smallest unit inputs and wrong-case Solana mints', () => {
    expect(() => formatAssetAmount('10.5', 'base', 'USDC')).toThrow();
    expect(() => formatAssetAmount(-1n, 'base', 'USDC')).toThrow();
    expect(() =>
      formatAssetAmount(
        '5000000',
        'solana',
        'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:epjfwdd5aufqssqem2qn1xzybapc8g4weggkzwytdt1v',
      ),
    ).toThrow();
  });
});

describe('isDetectedInFull', () => {
  it('distinguishes waiting, partial, detected-in-full, confirmed, and channels', () => {
    expect(
      isDetectedInFull({
        kind: 'single',
        amount: '10000000',
        amount_status: 'waiting',
        tolerance_bps: 0,
        received: { confirmed: '0', pending: '0' },
      }),
    ).toBe(false);

    expect(
      isDetectedInFull({
        kind: 'single',
        amount: '10000000',
        amount_status: 'waiting',
        tolerance_bps: 100,
        received: { confirmed: '0', pending: '9800000' },
      }),
    ).toBe(false);

    const detectedWithinTolerance = {
      kind: 'single',
      amount: '10000000',
      amount_status: 'waiting',
      tolerance_bps: 100,
      received: { confirmed: '0', pending: '9900000' },
    };
    expect(isDetectedInFull(detectedWithinTolerance)).toBe(true);
    expect(isPaid(detectedWithinTolerance)).toBe(false);

    expect(
      isDetectedInFull({
        kind: 'single',
        amount: '10000000',
        amount_status: 'paid',
        tolerance_bps: 0,
        received: { confirmed: '10000000', pending: '0' },
      }),
    ).toBe(true);

    expect(
      isDetectedInFull({
        kind: 'per_customer',
        amount: null,
        amount_status: 'waiting',
        tolerance_bps: 0,
        received: { confirmed: '50000000', pending: '10000000' },
      }),
    ).toBe(false);
  });
});
