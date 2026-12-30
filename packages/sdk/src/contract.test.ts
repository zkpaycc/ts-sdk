import type { Snapshot } from '@zkpay/registry';
import { beforeAll, describe, expect, it } from 'vitest';
import { SdkConfigError, createZkpay, type CreatePaymentParams, type ZkpayClient } from './index.js';

const {
  ZKPAY_CONTRACT_API_URL: baseUrl = '',
  ZKPAY_CONTRACT_TEST_API_KEY: testKey = '',
  ZKPAY_CONTRACT_LIVE_API_KEY: liveKey = '',
} = process.env;

const USDC: CreatePaymentParams = { network: 'base-sepolia', asset: 'USDC', amount: '12500000' };

describe.skipIf(baseUrl === '')('a running zkpay API', () => {
  let snapshot: Snapshot;

  beforeAll(async () => {
    const response = await fetch(`${baseUrl}/v2/registry`);
    snapshot = (await response.json()) as Snapshot;
  });

  const connect = (apiKey: string): ZkpayClient =>
    createZkpay({ apiKey, baseUrl, snapshot });

  it('derives the same payment as the SDK, and returns it by id, by digest and in the list', async () => {
    const zkpay = connect(testKey);

    const { payment } = await zkpay.createPayment({ ...USDC, referenceId: 'contract-test' });

    expect(payment).toMatchObject({ amount: USDC.amount, livemode: false, kind: 'single' });
    expect(payment.owner?.reference_id).toBe('contract-test');
    await expect(zkpay.getPayment(payment.id)).resolves.toMatchObject({ id: payment.id });
    await expect(zkpay.getPayment(payment.digest)).resolves.toMatchObject({ id: payment.id });
    const { data, unverified } = await zkpay.listPayments({ limit: 10 });
    expect(data.map(({ id }) => id)).toContain(payment.id);
    expect(unverified).toEqual([]);
  });

  it.each<CreatePaymentParams>([
    { network: 'sepolia', asset: 'ETH' },
    { network: 'solana-devnet', asset: 'USDC', amount: '12500000' },
    { network: 'sui-testnet', asset: 'SUI', amount: '12500000000' },
  ])('takes a payment in $asset on $network', async (params) => {
    await expect(connect(testKey).createPayment(params)).resolves.toBeDefined();
  });

  it('rejects passing destination when apiKey is set', async () => {
    await expect(
      connect(testKey).createPayment({
        ...USDC,
        destination: '0x1111111111111111111111111111111111111111',
      }),
    ).rejects.toBeInstanceOf(SdkConfigError);
  });

  it('reuses the same payment channel on repeated getOrCreateChannel calls', async () => {
    const zkpay = connect(testKey);
    const params = {
      network: 'base-sepolia',
      asset: 'USDC',
      referenceId: 'contract-channel',
    };

    const first = await zkpay.getOrCreateChannel(params);
    const second = await zkpay.getOrCreateChannel(params);

    expect(second.payment.id).toBe(first.payment.id);
    expect(second.depositAddress).toBe(first.depositAddress);
    expect(second.payment.warnings ?? []).toEqual([]);
  });

  it('refuses a payment on a testnet with a live key', async () => {
    await expect(connect(liveKey).createPayment(USDC)).rejects.toMatchObject({
      name: 'ZkpayApiError',
      status: 403,
      details: { reason: 'key_mode_mismatch' },
    });
  });
});
