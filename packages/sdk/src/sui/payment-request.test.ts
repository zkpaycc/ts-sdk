import { digestHex, type Deposit } from '@zkpay/core';
import { describe, expect, it } from 'vitest';
import { USDC_TYPE, makeSuiId } from '../../test/sui/payment.js';
import { toPaymentRequest } from './payment-request.js';

const DEPOSIT: Deposit = {
  family: 'sui',
  scheme: 1,
  address: `0x${'d3'.repeat(32)}`,
  raw: new Uint8Array(32).fill(0xd3),
  extras: {},
};

function linkOf(id: ReturnType<typeof makeSuiId>) {
  const request = toPaymentRequest(id, DEPOSIT);
  if (request.kind !== 'uri') throw new Error('Expected a link');
  const { protocol, pathname, searchParams } = new URL(request.uri);
  return { path: protocol + pathname, params: Object.fromEntries(searchParams) };
}

describe('a Sui payment request', () => {
  it('is a sui:pay link to the deposit, with the start of the digest as its UUID', () => {
    const id = makeSuiId({ coinType: USDC_TYPE, amount: 25_000_000n });
    const { path, params } = linkOf(id);

    expect(path).toBe('sui:pay');
    expect(params).toEqual({
      receiver: DEPOSIT.address,
      amount: '25000000',
      coinType: USDC_TYPE,
      nonce: expect.stringMatching(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/) as string,
    });
    expect(digestHex(id.payload)).toContain(params['nonce']?.replaceAll('-', ''));
  });

  it('names SUI when the payment has no asset term', () => {
    expect(linkOf(makeSuiId({ amount: 1n })).params).toMatchObject({ coinType: '0x2::sui::SUI' });
  });

  it('is only the address when any amount is welcome', () => {
    expect(toPaymentRequest(makeSuiId(), DEPOSIT)).toEqual({
      kind: 'address',
      address: DEPOSIT.address,
    });
  });
});
