import { describe, expect, it } from 'vitest';
import { isPaid } from './payment-status.js';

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
