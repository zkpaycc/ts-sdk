import { describe, expect, it } from 'vitest';
import { formatAssetAmount, parseAssetAmount, toAtomicAmount, type AmountInput } from './amounts.js';
import { AmountError } from './errors.js';

const LARGEST = 2n ** 256n - 1n;
const BASE_SEPOLIA_USDC = 'eip155:84532/erc20:0x036CbD53842c5426634e7929541eC2318f3dCF7e';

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

describe('parseAssetAmount', () => {
  it.each([
    ['10', 'base', 'USDC', '10000000'],
    ['25.50', 'base-sepolia', 'USDC', '25500000'],
    ['10', 'bnb', 'USDC', '10000000000000000000'],
    ['0.05', 'ethereum', 'ETH', '50000000000000000'],
    ['1.25', 'solana-devnet', 'SOL', '1250000000'],
    ['0.5', 'sui-testnet', 'SUI', '500000000'],
  ] as const)('reads %s on %s as %s with the decimals it has there', (decimal, network, asset, units) => {
    expect(parseAssetAmount(decimal, network, asset)).toBe(units);
  });

  it.each<[unknown, string]>([
    [10, 'Invalid decimal amount 10.'],
    ['1,000.00', 'Invalid decimal amount "1,000.00"'],
    ['-5', 'Invalid decimal amount "-5"'],
    [' 10', 'Invalid decimal amount " 10"'],
    ['1e3', 'Invalid decimal amount "1e3"'],
    ['0', 'must be greater than zero'],
    ['0.00', 'must be greater than zero'],
    ['1.1234567', 'USDC on base supports at most 6 decimal places, got 7'],
    [`1${'0'.repeat(80)}`, 'is too large'],
  ])('refuses %j and says why', (decimal, reason) => {
    expect(() => parseAssetAmount(decimal as string, 'base', 'USDC')).toThrow(reason);
  });

  it.each(['UNKNOWN', BASE_SEPOLIA_USDC])('names the assets of the network instead of %s', (asset) => {
    expect(() => parseAssetAmount('10', 'base', asset)).toThrow(
      `Unknown asset "${asset}" on Base. Use one of: USDC, ETH`,
    );
  });
});

describe('formatAssetAmount', () => {
  it.each([
    ['10000000', 'base', 'USDC', '10.00'],
    [25_501_234n, 'base-sepolia', 'USDC', '25.501234'],
    ['10000000000000000000', 'bnb', 'USDC', '10.00'],
    ['50000000000000000', 'ethereum', 'ETH', '0.05'],
    ['0', 'base', 'USDC', '0.00'],
    ['0', 'ethereum', 'ETH', '0'],
    ['5000000', 'base-sepolia', BASE_SEPOLIA_USDC, '5.00'],
  ] as const)('writes %s on %s of %s as %s', (units, network, asset, decimal) => {
    expect(formatAssetAmount(units, network, asset)).toBe(decimal);
  });

  it.each<[string | bigint, string]>([
    ['10.5', 'Invalid smallest-unit amount "10.5"'],
    [-1n, 'Amount -1 must not be negative'],
  ])('refuses %s', (units, reason) => {
    expect(() => formatAssetAmount(units, 'base', 'USDC')).toThrow(reason);
  });

  it('does not find a Solana token by an address in the wrong case', () => {
    const asset =
      'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:epjfwdd5aufqssqem2qn1xzybapc8g4weggkzwytdt1v';

    expect(() => formatAssetAmount('5000000', 'solana', asset)).toThrow(`Unknown asset "${asset}"`);
  });
});
