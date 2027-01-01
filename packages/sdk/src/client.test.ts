import { UnsupportedAnchorError, decodeId } from '@zkpay/core';
import { NETWORKS, getSnapshot } from '@zkpay/registry';
import { describe, expect, it } from 'vitest';
import { FOREIGN_WALLET, WALLETS, withStatus } from '../test/merchant.js';
import { anchorFromRegistry } from './anchors.js';
import { DEFAULT_LAUNCH_ADAPTERS } from './chains.js';
import { createZkpay, type VerifiedWebhook } from './index.js';
import { TEST_WEBHOOK_SIGNER, createWebhookFixtures, signTestEvent } from './testing.js';

const zkpay = createZkpay({ webhookSigners: [TEST_WEBHOOK_SIGNER] });

describe('createPaymentId', () => {
  it.each([
    ['base-sepolia', WALLETS.evm],
    ['solana-devnet', WALLETS.solana],
    ['sui-testnet', WALLETS.sui],
  ])('pays the destination for %s', async (network, wallet) => {
    const { id } = await zkpay.createPaymentId({ network, asset: 'USDC', destination: wallet });

    const { family, destination, networkRef } = zkpay.assertOwnId(id, wallet).fields;
    const adapter = DEFAULT_LAUNCH_ADAPTERS.find(({ code }) => code === family);
    expect(adapter?.formatAddress(destination, networkRef)).toBe(wallet);
  });

  it('refuses a network that is not open yet', async () => {
    await expect(
      zkpay.createPaymentId({ network: 'base', asset: 'USDC', destination: WALLETS.evm }),
    ).rejects.toBeInstanceOf(UnsupportedAnchorError);
  });

  it('refuses a contract that is closed, also when the config names it', async () => {
    const snapshot = withStatus(NETWORKS.BASE_SEPOLIA, 'recovery-only');
    const anchor = anchorFromRegistry(snapshot, 'eip155', 1, NETWORKS.BASE_SEPOLIA);
    const zkpay = createZkpay({ snapshot, anchorOverrides: { 'base-sepolia': anchor } });

    await expect(
      zkpay.createPaymentId({ network: 'base-sepolia', asset: 'USDC', destination: WALLETS.evm }),
    ).rejects.toThrow('is closed for new payments');
  });

  it('goes through the contract that the config names where the registry lists none', async () => {
    const anchor = anchorFromRegistry(getSnapshot(), 'eip155', 1, NETWORKS.BASE_SEPOLIA);
    const snapshot = withStatus(NETWORKS.BASE_SEPOLIA, 'planned');
    const early = createZkpay({ snapshot, anchorOverrides: { 'base-sepolia': anchor } });

    const { id } = await early.createPaymentId({
      network: 'base-sepolia',
      asset: 'USDC',
      destination: WALLETS.evm,
    });

    expect(decodeId(id).fields.anchor).toEqual(anchor.anchor);
  });

  it('requires a non-empty destination', async () => {
    await expect(
      zkpay.createPaymentId({ network: 'base-sepolia', asset: 'USDC', destination: '' }),
    ).rejects.toThrow('createPaymentId requires a non-empty destination');
  });

  it('refuses a price that is over', async () => {
    const quoteExpiry = new Date(Date.now() - 1_000);

    await expect(
      zkpay.createPaymentId({
        network: 'base-sepolia',
        asset: 'USDC',
        destination: WALLETS.evm,
        quoteExpiry,
      }),
    ).rejects.toThrow('quoteExpiry is in the past');
  });

  it('refuses an option that only createPayment has', async () => {
    const params = {
      network: 'base-sepolia',
      asset: 'USDC',
      destination: WALLETS.evm,
      referenceId: 'ORD-4411',
    };

    await expect(zkpay.createPaymentId(params)).rejects.toThrow(
      'createPaymentId has no option "referenceId"',
    );
  });
});

describe('getAsset', () => {
  it('tells the decimals on each network', () => {
    expect(zkpay.getAsset('base', 'USDC').decimals).toBe(6);
    expect(zkpay.getAsset('bnb', 'USDC').decimals).toBe(18);
  });

  it('names the assets there are', () => {
    expect(() => zkpay.getAsset('sui', 'USDT')).toThrow(
      'Unknown asset "USDT" on Sui. Use one of: USDC, SUI',
    );
  });
});

describe('verifyWebhook of the client', () => {
  async function verify(
    name: 'underpaid' | 'foreignDestination' | 'foreignAnchor',
    expected?: { readonly destination?: string },
  ): Promise<VerifiedWebhook> {
    const fixtures = await createWebhookFixtures({ destination: WALLETS.evm });
    const { rawBody, headers } = fixtures[name];
    return zkpay.verifyWebhook(rawBody, headers, {
      isMyPayment: () => true,
      ...(expected === undefined ? {} : { expected }),
    });
  }

  it('returns the event of an own payment', async () => {
    await expect(verify('underpaid')).resolves.toMatchObject({
      event: { type: 'payment.partial', data: { payment: { amount_status: 'partial' } } },
      signer: TEST_WEBHOOK_SIGNER,
    });
  });

  it('accepts a payment to another wallet when expected.destination is not set', async () => {
    await expect(verify('foreignDestination')).resolves.toMatchObject({
      signer: TEST_WEBHOOK_SIGNER,
    });
  });

  it('refuses a payment to another wallet when expected.destination is set', async () => {
    await expect(verify('foreignDestination', { destination: WALLETS.evm })).rejects.toMatchObject({
      name: 'WebhookVerificationError',
      code: 'terms_mismatch',
    });
  });

  it('refuses a payment through another contract', async () => {
    await expect(verify('foreignAnchor')).rejects.toMatchObject({
      name: 'WebhookVerificationError',
      code: 'body_mismatch',
    });
  });

  it('refuses a deposit address that does not belong to the payment', async () => {
    const { event } = (await createWebhookFixtures({ destination: WALLETS.evm })).underpaid;
    const payment = { ...event.data.payment, deposit_address: FOREIGN_WALLET };
    const { rawBody, headers } = await signTestEvent({
      ...event,
      data: { payment } as typeof event.data,
    });

    await expect(
      zkpay.verifyWebhook(rawBody, headers, { isMyPayment: () => true }),
    ).rejects.toMatchObject({
      code: 'body_mismatch',
      message: 'The deposit_address of the payment is wrong',
    });
  });

  it('refuses a misspelled check', async () => {
    const { underpaid } = await createWebhookFixtures({ destination: WALLETS.evm });
    const checks = { isMyPayments: () => true } as object;

    await expect(
      zkpay.verifyWebhook(underpaid.rawBody, underpaid.headers, checks),
    ).rejects.toMatchObject({ name: 'SdkConfigError' });
  });
});
