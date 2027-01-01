import { describe, expect, it } from 'vitest';
import { isDetectedInFull, isPaid } from './payment-status.js';

describe('isPaid', () => {
  it.each(['paid', 'paid_within_tolerance', 'overpaid', 'paid_late'])('is true for %s', (status) => {
    expect(isPaid({ amount_status: status })).toBe(true);
  });

  it.each([
    'waiting',
    'seen',
    'below_minimum',
    'partial',
    'wrong_asset',
    'wrong_network',
    'arrivals',
    'a_new_status',
  ])('is false for %s', (status) => {
    expect(isPaid({ amount_status: status })).toBe(false);
  });

  it('is false for a payment without a status', () => {
    expect(isPaid({})).toBe(false);
  });

  it('stays true while the forward to the merchant is held', () => {
    const held = { status: 'held', amount_status: 'paid' };

    expect(isPaid(held)).toBe(true);
  });
});

describe('isDetectedInFull', () => {
  const waiting = {
    kind: 'single',
    amount: '10000000',
    amount_status: 'waiting',
    tolerance_bps: 100,
    received: { confirmed: '0', pending: '0' },
  };

  it('is false while nothing has arrived', () => {
    expect(isDetectedInFull(waiting)).toBe(false);
  });

  it('is false for less than the tolerance allows', () => {
    const received = { confirmed: '0', pending: '9899999' };

    expect(isDetectedInFull({ ...waiting, received })).toBe(false);
  });

  it('is true for the least that the tolerance allows, before the payment is paid', () => {
    const payment = { ...waiting, received: { confirmed: '0', pending: '9900000' } };

    expect(isDetectedInFull(payment)).toBe(true);
    expect(isPaid(payment)).toBe(false);
  });

  it('adds what is confirmed to what is on its way', () => {
    const received = { confirmed: '4000000', pending: '6000000' };

    expect(isDetectedInFull({ ...waiting, received })).toBe(true);
  });

  it('is true for a payment that is paid', () => {
    const received = { confirmed: '10000000', pending: '0' };

    expect(isDetectedInFull({ ...waiting, amount_status: 'paid', received })).toBe(true);
  });

  it('is false for a channel, which asks for no amount', () => {
    const received = { confirmed: '50000000', pending: '10000000' };

    expect(isDetectedInFull({ ...waiting, kind: 'per_customer', amount: null, received })).toBe(false);
  });
});
