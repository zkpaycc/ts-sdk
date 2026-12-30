import { AddressError } from '@zkpay/core';
import { createRegistryClient, getSnapshot } from '@zkpay/registry';
import { describe, expect, it } from 'vitest';
import { WALLETS } from '../../test/merchant.js';
import type { PayerPayment } from '../api/types.js';
import { AmountError, SdkConfigError } from '../errors.js';
import { assertExpectedTerms, type VerifyWebhookExpectedTerms } from './expected-terms.js';

const USDC_ON_BASE = {
  network: 'eip155:8453',
  destination: `eip155:8453:${WALLETS.evm}`,
  asset: 'eip155:8453/erc20:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  amount: '100000000',
} as PayerPayment;
const SOLANA_PAYMENT = {
  network: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
  destination: `solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1:${WALLETS.solana}`,
  asset: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1/slip44:501',
  amount: '1000000',
} as PayerPayment;
const SUI_PAYMENT = {
  network: 'sui:testnet',
  destination: `sui:testnet:${WALLETS.sui}`,
  asset: 'sui:testnet/slip44:784',
  amount: '1000000',
} as PayerPayment;
const UNLISTED = '0x4200000000000000000000000000000000000042';

function check(expected: VerifyWebhookExpectedTerms, payment = USDC_ON_BASE): () => void {
  return () => {
    assertExpectedTerms(payment, expected, createRegistryClient(getSnapshot()));
  };
}

describe('assertExpectedTerms', () => {
  it.each<[string, VerifyWebhookExpectedTerms]>([
    ['nothing', {}],
    ['names and digits', { network: 'base', asset: 'USDC', amount: '100000000' }],
    ['a CAIP-2 id and a bigint', { network: 'eip155:8453', amount: 100_000_000n }],
    ['a symbol in small letters', { asset: 'usdc' }],
    ['a CAIP-19 id', { asset: USDC_ON_BASE.asset }],
    ['a CAIP-19 id without capitals', { asset: USDC_ON_BASE.asset.toLowerCase() }],
    ['a matching EVM destination', { destination: WALLETS.evm }],
    ['a matching lowercase EVM destination', { destination: WALLETS.evm.toLowerCase() }],
  ])('takes %s, as createPayment does', (_label, expected) => {
    expect(check(expected)).not.toThrow();
  });

  it('matches Solana and Sui destinations and refuses cross-family addresses with terms_mismatch', () => {
    expect(check({ destination: WALLETS.solana }, SOLANA_PAYMENT)).not.toThrow();
    expect(check({ destination: WALLETS.sui }, SUI_PAYMENT)).not.toThrow();
    expect(
      check({ destination: `0x${WALLETS.sui.slice(2).replace(/^0+/, '')}` }, SUI_PAYMENT),
    ).not.toThrow();

    expect(check({ destination: WALLETS.solana }, USDC_ON_BASE)).toThrow(
      expect.objectContaining({
        code: 'terms_mismatch',
        message: "The payment's destination is not the one in expected",
      }) as Error,
    );
    expect(check({ destination: WALLETS.evm }, SOLANA_PAYMENT)).toThrow(
      expect.objectContaining({ code: 'terms_mismatch' }) as Error,
    );
  });

  it.each<[string, VerifyWebhookExpectedTerms]>([
    ['network', { network: 'base-sepolia' }],
    ['asset', { asset: 'USDT' }],
    ['asset', { asset: 'ETH' }],
    ['asset', { asset: 'eip155:8453/slip44:60' }],
    ['asset', { asset: USDC_ON_BASE.asset.replace('8453', '1') }],
    ['amount', { amount: '100000001' }],
    ['amount', { asset: 'USDC', amount: '100' }],
    ['destination', { destination: '0x2222222222222222222222222222222222222222' }],
  ])('refuses another %s: %j', (term, expected) => {
    expect(check(expected)).toThrow(
      expect.objectContaining({
        code: 'terms_mismatch',
        message: `The payment's ${term} is not the one in expected`,
      }) as Error,
    );
  });

  it('refuses a payment of any amount when an amount is expected', () => {
    expect(check({ amount: '1' }, { ...USDC_ON_BASE, amount: null })).toThrow(
      expect.objectContaining({ code: 'terms_mismatch' }) as Error,
    );
  });

  it('compares a token that zkpay does not list by its id', () => {
    const payment = { ...USDC_ON_BASE, asset: `eip155:8453/erc20:${UNLISTED}` };

    expect(check({ asset: `eip155:8453/erc20:${UNLISTED}` }, payment)).not.toThrow();
    expect(check({ asset: 'USDC' }, payment)).toThrow(
      expect.objectContaining({ code: 'terms_mismatch' }) as Error,
    );
  });

  it.each<[string, VerifyWebhookExpectedTerms]>([
    ['Unknown network "bsae"', { network: 'bsae' }],
    ['Unknown asset "USDX"', { asset: 'USDX' }],
    ['Unknown asset "USDT" on Base. Use one of: USDC, ETH', { network: 'base', asset: 'USDT' }],
    ['expected has no option "amout"', { amout: '1' } as VerifyWebhookExpectedTerms],
    ['amount is undefined', { amount: undefined } as unknown as VerifyWebhookExpectedTerms],
    ['expected.destination cannot be empty', { destination: '' }],
  ])('reports a mistake in the code of the merchant: %s', (message, expected) => {
    expect(check(expected)).toThrow(SdkConfigError);
    expect(check(expected)).toThrow(message);
  });

  it('throws AddressError for a malformed expected.destination', () => {
    expect(check({ destination: 'not-an-address' })).toThrow(AddressError);
  });

  it('refuses an amount that is not in the smallest unit', () => {
    expect(check({ amount: '100.00' })).toThrow(AmountError);
  });
});
