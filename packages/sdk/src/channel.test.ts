import { describe, expect, it, vi } from 'vitest';
import { SdkConfigError, createZkpay } from './index.js';
import { renderPayment } from '../test/api/render-payment.js';

const EVM_DEST = '0x1111111111111111111111111111111111111111';

describe('getOrCreateChannel', () => {
  it('requires an apiKey and a non-empty referenceId', async () => {
    const anon = createZkpay();
    await expect(
      anon.getOrCreateChannel({ network: 'base-sepolia', asset: 'USDC', referenceId: 'cust_1' }),
    ).rejects.toBeInstanceOf(SdkConfigError);

    const authed = createZkpay({
      apiKey: 'zk_test_prefix01_secretsecretsecretsecretsecret00',
      fetch: vi.fn(),
    });
    await expect(
      authed.getOrCreateChannel({ network: 'base-sepolia', asset: 'USDC', referenceId: '   ' }),
    ).rejects.toBeInstanceOf(SdkConfigError);
  });

  it('sends reuse_channel: true and optional webhook_url, and verifies the returned channel', async () => {
    const probe = createZkpay();
    const minted = await probe.createPaymentId({
      network: 'base-sepolia',
      asset: 'USDC',
      destination: EVM_DEST,
    });
    const payment = renderPayment(minted.id, minted.deposit.address, {
      kind: 'per_customer',
      owner: {
        reference_id: 'cust_42',
        registered_via: 'api_key:prefix01',
        resolution: null,
        deliveries_url: `/v2/events?payment=${minted.id}`,
      },
    });
    const fetchFn = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      const bodyText = typeof init?.body === 'string' ? init.body : '';
      const body = JSON.parse(bodyText) as Record<string, unknown>;
      expect(body['reuse_channel']).toBe(true);
      expect(body['kind']).toBe('per_customer');
      expect(body['reference_id']).toBe('cust_42');
      expect(body['webhook_url']).toBe('https://shop.example/channel-hook');
      return Promise.resolve(
        new Response(JSON.stringify(payment), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });

    const client = createZkpay({
      apiKey: 'zk_test_prefix01_secretsecretsecretsecretsecret00',
      fetch: fetchFn,
    });
    const channel = await client.getOrCreateChannel({
      network: 'base-sepolia',
      asset: 'USDC',
      referenceId: 'cust_42',
      webhookUrl: 'https://shop.example/channel-hook',
    });

    expect(channel.payment.id).toBe(minted.id);
    expect(channel.depositAddress).toBe(minted.deposit.address);
    expect(channel.checkoutUrl).toContain(minted.id);
  });

  it('refuses destination on getOrCreateChannel', async () => {
    const client = createZkpay({
      apiKey: 'zk_test_prefix01_secretsecretsecretsecretsecret00',
      fetch: vi.fn(),
    });

    await expect(
      client.getOrCreateChannel({
        network: 'base-sepolia',
        asset: 'USDC',
        referenceId: 'cust_42',
        destination: EVM_DEST,
      } as never),
    ).rejects.toMatchObject({
      name: 'SdkConfigError',
      message: expect.stringContaining('getOrCreateChannel has no option "destination"') as string,
    });
  });

  it('refuses a channel returned for another asset', async () => {
    const probe = createZkpay();
    const minted = await probe.createPaymentId({
      network: 'base-sepolia',
      asset: 'ETH',
      destination: EVM_DEST,
    });
    const wrongAsset = renderPayment(minted.id, minted.deposit.address, { kind: 'per_customer' });
    const client = createZkpay({
      apiKey: 'zk_test_prefix01_secretsecretsecretsecretsecret00',
      fetch: vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify(wrongAsset), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      ),
    });

    await expect(
      client.getOrCreateChannel({ network: 'base-sepolia', asset: 'USDC', referenceId: 'cust_42' }),
    ).rejects.toMatchObject({ name: 'DestinationMismatchError', field: 'asset' });
  });
});
