import { readFileSync } from 'node:fs';
import { decodeId, digest, digestHex, encodeId, paymentRef } from '@zkpay/core';
import { createRegistryClient, getSnapshot } from '@zkpay/registry';
import { describe, expect, it } from 'vitest';
import { FOREIGN_WALLET } from '../test/merchant.js';
import { DEFAULT_LAUNCH_ADAPTERS } from './chains.js';
import type { Payment } from './index.js';
import { findMismatch } from './payment-check.js';

/** Rendered by the backend itself. */
const PAYMENTS = JSON.parse(
  readFileSync(new URL('../test/api/payments.json', import.meta.url), 'utf8'),
) as readonly Payment[];
const registry = createRegistryClient(getSnapshot());

function find(payment: Payment, depositAddress?: string): string | undefined {
  const decoded = decodeId(payment.id);
  const adapter = DEFAULT_LAUNCH_ADAPTERS.find(({ code }) => code === decoded.fields.family);
  if (adapter === undefined) throw new Error('There is no adapter for this payment');
  return findMismatch(payment, decoded, {
    family: adapter.family,
    registry,
    formatAddress: (bytes) => adapter.formatAddress(bytes, decoded.fields.networkRef),
    ...(depositAddress === undefined ? {} : { depositAddress }),
  });
}

describe('findMismatch', () => {
  it.each(PAYMENTS.map((payment) => [payment.asset, payment] as const))(
    'accepts a payment in %s as the backend writes it',
    (_asset, payment) => {
      expect(find(payment, payment.deposit_address)).toBeUndefined();
    },
  );

  const [usdc] = PAYMENTS as readonly [Payment];

  it('accepts EVM addresses without the capitals of their checksum', () => {
    const lowerCase = {
      ...usdc,
      anchor: usdc.anchor.toLowerCase(),
      destination: usdc.destination.toLowerCase(),
      asset: usdc.asset.toLowerCase(),
      deposit_address: usdc.deposit_address.toLowerCase(),
    };

    expect(find(lowerCase, usdc.deposit_address)).toBeUndefined();
  });

  it.each<[keyof Payment, unknown]>([
    ['digest', '00'.repeat(32)],
    ['ref', 'AAAAA-BBBBB'],
    ['scheme', 'eip155/2'],
    ['network', 'eip155:8453'],
    ['anchor', `eip155:84532:${FOREIGN_WALLET}`],
    ['destination', `eip155:84532:${FOREIGN_WALLET}`],
    ['destination', usdc.destination.replace('84532', '8453')],
    ['destination', FOREIGN_WALLET],
    ['asset', 'eip155:84532/slip44:60'],
    ['amount', '1'],
    ['amount', 25_000_000],
    ['amount', null],
    ['deposit_address', FOREIGN_WALLET],
    ['quote_expiry', '2036-01-31T12:00:01Z'],
    ['quote_expiry', null],
    ['quote_expiry', 'nonsense'],
  ])('finds another %s: %j', (field, value) => {
    expect(find({ ...usdc, [field]: value }, usdc.deposit_address)).toBe(field);
  });

  it.each(['digest', 'ref', 'scheme', 'network', 'anchor', 'destination', 'asset', 'amount'] as const)(
    'finds that %s is missing',
    (field) => {
      expect(find({ ...usdc, [field]: undefined })).toBe(field);
    },
  );

  it('compares a Solana address letter by letter', () => {
    const payment = PAYMENTS.find(({ network }) => network.startsWith('solana:')) as Payment;
    const { destination, deposit_address: address } = payment;

    expect(find({ ...payment, destination: destination.toLowerCase() })).toBe('destination');
    expect(find({ ...payment, deposit_address: address.toLowerCase() }, address)).toBe(
      'deposit_address',
    );
  });

  it('leaves the deposit address alone when it cannot be derived', () => {
    expect(find({ ...usdc, deposit_address: FOREIGN_WALLET })).toBeUndefined();
  });

  it('finds an expiry on a payment that has none', () => {
    const [, eth] = PAYMENTS as readonly [Payment, Payment];

    expect(find({ ...eth, quote_expiry: '2036-01-31T12:00:00Z' })).toBe('quote_expiry');
  });

  it('knows that a payment without an amount is never of kind single', () => {
    const [, eth] = PAYMENTS as readonly [Payment, Payment];

    expect(find({ ...eth, kind: 'single' })).toBe('kind');
    expect(find({ ...eth, kind: 'a_new_kind' })).toBeUndefined();
  });

  it('refuses a payment on a network that nobody can name', () => {
    const payment = PAYMENTS.find(({ network }) => network === 'sui:testnet') as Payment;
    const { fields } = decodeId(payment.id);
    const id = encodeId({ ...fields, networkRef: Uint8Array.of(1, 2, 3, 4) });
    const { payload } = decodeId(id);

    expect(
      find({ ...payment, id, digest: digestHex(payload), ref: paymentRef(digest(payload)) }),
    ).toBe('network');
  });
});
