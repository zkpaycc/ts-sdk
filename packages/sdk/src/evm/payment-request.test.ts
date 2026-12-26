import { parse } from '@zkpay/core';
import { describe, expect, it } from 'vitest';
import { makeEvmPayment, type EvmIdOptions } from '../../test/evm/payment.js';
import { parseEip55Address } from './address.js';
import { toPaymentRequest } from './payment-request.js';

const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const asset = parseEip55Address(USDC);

describe('toPaymentRequest', () => {
  it.each<[string, EvmIdOptions, string]>([
    ['the coin of the chain', { amount: 123_456n }, 'ethereum:DEPOSIT@8453?value=123456'],
    ['any amount of the coin', {}, 'ethereum:DEPOSIT@8453'],
    [
      'a token',
      { asset, amount: 25_000_000n },
      `ethereum:${USDC}@8453/transfer?address=DEPOSIT&uint256=25000000`,
    ],
    ['any amount of a token', { asset }, `ethereum:${USDC}@8453/transfer?address=DEPOSIT`],
  ])('links to %s', async (_name, options, uri) => {
    const { id, deposit } = await makeEvmPayment({ chainId: 8453n, ...options });
    expect(toPaymentRequest(id, deposit)).toEqual({
      kind: 'uri',
      uri: uri.replace('DEPOSIT', deposit.address),
      address: deposit.address,
    });
  });

  it.each<[string, EvmIdOptions]>([
    ['the coin', {}],
    ['a token', { asset }],
  ])('writes a link for %s that pays the deposit address', async (_name, options) => {
    const { id, deposit } = await makeEvmPayment({ chainId: 8453n, ...options });
    const { address } = deposit;
    const request = toPaymentRequest(id, deposit);
    expect(parse(request.kind === 'uri' ? request.uri : '')).toMatchObject({
      items: [{ kind: 'chainRequest', family: 'eip155', network: 'eip155:8453', address }],
    });
  });
});
