import { readFileSync } from 'node:fs';
import { decodeId, encodeId } from '@zkpay/core';
import { describe, expect, it } from 'vitest';
import { FOREIGN_WALLET } from '../test/merchant.js';
import {
  DestinationMismatchError,
  TransportError,
  UnsupportedFamilyError,
  parsePayment,
  type PayerPayment,
} from './index.js';

/** Rendered by the backend itself. */
const PAYMENTS = JSON.parse(
  readFileSync(new URL('../test/api/payments.json', import.meta.url), 'utf8'),
) as readonly [PayerPayment, ...PayerPayment[]];
const [USDC, ETH] = PAYMENTS;

const TRANSFER = {
  network: 'eip155:84532',
  tx_hash: `0x${'11'.repeat(32)}`,
  asset: USDC.asset,
  amount: '25000000',
  from: null,
  status: 'confirmed',
  match: 'expected',
  source: 'transfer',
  block_number: '1234',
  block_time: '2026-12-25T10:05:00Z',
};
const SETTLEMENT = {
  network: 'eip155:84532',
  tx_hash: `0x${'22'.repeat(32)}`,
  kind: 'forward',
  asset: USDC.asset,
  merchant_amount: '24875000',
  fee_amount: '125000',
  swept_by: null,
  block_time: '2026-12-25T10:06:00Z',
};

function without(record: object, field: string): object {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== field));
}

describe('parsePayment', () => {
  it.each(PAYMENTS.map((payment) => [payment.asset, payment] as const))(
    'returns a payment in %s as the API wrote it',
    (_asset, payment) => {
      expect(parsePayment(payment.id, payment)).toEqual(payment);
    },
  );

  it('takes a payment with its transfers and forwards', () => {
    const paid = { ...USDC, transfers: [TRANSFER], settlements: [SETTLEMENT], exceptions: ['late'] };

    expect(parsePayment(USDC.id, paid)).toEqual(paid);
  });

  it('takes the id in capitals, as a QR code has it', () => {
    expect(parsePayment(USDC.id.toUpperCase(), USDC)).toEqual(USDC);
  });

  it('keeps the statuses and fields that this version does not know', () => {
    const newer = { ...USDC, status: 'a_new_one', risk: { score: 3 } };

    expect(parsePayment(USDC.id, newer)).toEqual(newer);
  });

  it.each([undefined, null, 'payment', 7, []])('refuses %j, which is no payment', (answer) => {
    expect(() => parsePayment(USDC.id, answer)).toThrow(TransportError);
  });

  it.each(Object.keys(USDC))('refuses a payment without its %s', (field) => {
    expect(() => parsePayment(USDC.id, without(USDC, field))).toThrow(TransportError);
  });

  it.each<[what: string, field: string, value: unknown]>([
    ['a status that is no text', 'status', 7],
    ['a negative amount', 'received', { confirmed: '-1', pending: '0' }],
    ['an amount with decimals', 'received', { confirmed: '2.5', pending: '0' }],
    ['an amount as a number', 'received', { confirmed: 25, pending: '0' }],
    ['no pending amount', 'received', { confirmed: '25' }],
    ['a sequence that is no whole number', 'sequence', 1.5],
    ['a negative sequence', 'sequence', -1],
    ['a tolerance as text', 'tolerance_bps', '100'],
    ['a mode that is not yes or no', 'livemode', 'false'],
    ['a creation at no real time', 'created_at', 'soon'],
    ['a list of transfers that is none', 'transfers', {}],
    ['an incomplete transfer', 'transfers', [TRANSFER, without(TRANSFER, 'tx_hash')]],
    ['a transfer at no real time', 'transfers', [{ ...TRANSFER, block_time: 'soon' }]],
    ['a forward whose fee is no amount', 'settlements', [{ ...SETTLEMENT, fee_amount: null }]],
    ['an exception that is no text', 'exceptions', [7]],
    ['metadata that is no text', 'metadata', { cart: 4411 }],
    ['metadata as a list', 'metadata', ['4411']],
  ])('refuses a payment with %s', (_what, field, value) => {
    expect(() => parsePayment(USDC.id, { ...USDC, [field]: value })).toThrow(
      `The zkpay API answered with a payment whose ${field} cannot be read`,
    );
  });

  it('refuses another payment than the one with this id', () => {
    expect(() => parsePayment(USDC.id, ETH)).toThrow(DestinationMismatchError);
    expect(() => parsePayment(USDC.id, ETH)).toThrow(expect.objectContaining({ field: 'id' }));
  });

  it('refuses a payment that disagrees with its own id', () => {
    const forged = { ...USDC, destination: `eip155:84532:${FOREIGN_WALLET}` };

    expect(() => parsePayment(USDC.id, forged)).toThrow(
      expect.objectContaining({ name: 'DestinationMismatchError', field: 'destination' }),
    );
  });

  it('says that it cannot check a family it does not know', () => {
    const { fields } = decodeId(USDC.id);
    const id = encodeId({ ...fields, family: 0x02 });

    expect(() => parsePayment(id, { ...USDC, id })).toThrow(UnsupportedFamilyError);
  });
});
