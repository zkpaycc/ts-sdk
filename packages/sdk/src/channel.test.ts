import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeApi, refusal } from '../test/api/fake-api.js';
import { renderPayment } from '../test/api/render-payment.js';
import { WALLETS } from '../test/merchant.js';
import {
  createZkpay,
  type CreatePaymentIdParams,
  type GetOrCreateChannelParams,
  type Payment,
  type ZkpayClient,
  type ZkpayConfig,
} from './index.js';

const ALICE: GetOrCreateChannelParams = {
  network: 'base-sepolia',
  asset: 'USDC',
  referenceId: 'customer:alice',
};

describe('getOrCreateChannel', () => {
  let api: FakeApi;
  let zkpay: ZkpayClient;

  beforeEach(async () => {
    api = await FakeApi.start();
    zkpay = connect();
  });
  afterEach(() => {
    api.close();
  });

  function connect(config: Partial<ZkpayConfig> = {}): ZkpayClient {
    return createZkpay({ apiKey: 'zk_test_1', baseUrl: api.url, ...config });
  }

  async function mint(terms: Partial<CreatePaymentIdParams>): Promise<Payment> {
    const { id, deposit } = await zkpay.createPaymentId({
      network: 'base-sepolia',
      asset: 'USDC',
      destination: WALLETS.evm,
      ...terms,
    });
    return renderPayment(id, deposit.address);
  }

  it('returns the address of the customer, and the same one the next time', async () => {
    const first = await zkpay.getOrCreateChannel(ALICE);
    const second = await zkpay.getOrCreateChannel(ALICE);

    expect(first.payment).toEqual(api.payments.get(first.payment.id));
    expect(first.depositAddress).toBe(first.payment.deposit_address);
    expect(first.checkoutUrl).toBe(`https://pay.zkpay.cc/p/${first.payment.id}`);
    expect(second).toEqual(first);
  });

  it('keeps the channels of one customer in different coins apart', async () => {
    const usdc = await zkpay.getOrCreateChannel(ALICE);
    const eth = await zkpay.getOrCreateChannel({ ...ALICE, asset: 'ETH' });

    expect(eth.depositAddress).not.toBe(usdc.depositAddress);
  });

  it('asks for a channel with the options of the call', async () => {
    await zkpay.getOrCreateChannel({ ...ALICE, webhookUrl: 'https://shop.example/hook' });

    expect(api.requests.map(({ body }) => body)).toEqual([
      {
        network: 'eip155:84532',
        asset: 'eip155:84532/erc20:0x036cbd53842c5426634e7929541ec2318f3dcf7e',
        kind: 'per_customer',
        reuse_channel: true,
        reference_id: 'customer:alice',
        webhook_url: 'https://shop.example/hook',
      },
    ]);
  });

  it('sends the same request again when the first answer is lost', async () => {
    api.intercept = () => (api.requests.length === 1 ? 'connection lost' : undefined);

    await zkpay.getOrCreateChannel(ALICE);

    const [first, second] = api.requests;
    expect(api.requests).toHaveLength(2);
    expect(second?.body).toEqual(first?.body);
  });

  it('leaves no idempotency key behind, because asking twice gives the same channel', async () => {
    await zkpay.getOrCreateChannel(ALICE);

    expect(api.requests[0]?.headers).not.toHaveProperty('idempotency-key');
  });

  it('logs what the API warns about', async () => {
    const warn = vi.fn();
    const message = 'webhook_url was ignored, because the channel exists';
    api.tamper = (payment) => ({ ...payment, warnings: [{ code: 'ignored_field', message }] });

    await connect({ logger: { warn } }).getOrCreateChannel(ALICE);

    expect(warn.mock.calls).toEqual([[message, { code: 'ignored_field' }]]);
  });

  it("passes the API's refusal on as it is", async () => {
    api.intercept = () => refusal(422, 'kind_not_supported');

    await expect(zkpay.getOrCreateChannel(ALICE)).rejects.toMatchObject({
      name: 'ZkpayApiError',
      code: 'kind_not_supported',
    });
  });

  it.each<[string, () => Partial<Payment> | Promise<Partial<Payment>>]>([
    ['network', () => mint({ network: 'sepolia' })],
    ['asset', () => mint({ asset: 'ETH' })],
    ['amount', () => mint({ amount: '1' })],
    ['quote_expiry', () => mint({ quoteExpiry: new Date('2036-01-31T12:00:00Z') })],
    ['kind', () => ({ kind: 'forwarding' })],
  ])('refuses a channel with another %s', async (field, changesOf) => {
    const changes = await changesOf();
    api.tamper = (channel) => ({ ...channel, ...changes });

    await expect(zkpay.getOrCreateChannel(ALICE)).rejects.toMatchObject({
      name: 'DestinationMismatchError',
      field,
    });
  });

  it.each([
    ['belongs to another customer', { reference_id: 'customer:bob' }],
    ['does not say whose it is', undefined],
  ])('refuses a channel that %s', async (_label, change) => {
    api.tamper = ({ owner, ...channel }) => ({
      ...channel,
      ...(change === undefined ? {} : { owner: { ...owner, ...change } }),
    });

    await expect(zkpay.getOrCreateChannel(ALICE)).rejects.toMatchObject({
      name: 'DestinationMismatchError',
      field: 'reference_id',
    });
  });

  it('needs an apiKey', async () => {
    const anonymous = createZkpay({ baseUrl: api.url });

    await expect(anonymous.getOrCreateChannel(ALICE)).rejects.toMatchObject({
      name: 'SdkConfigError',
      message: 'getOrCreateChannel needs an apiKey',
    });
    expect(api.requests).toEqual([]);
  });

  it.each<[string, object]>([
    ['requires a non-empty referenceId', { referenceId: '   ' }],
    ['has no option "destination"', { destination: WALLETS.evm }],
  ])('refuses a mistake before it asks the API: %s', async (message, change) => {
    await expect(zkpay.getOrCreateChannel({ ...ALICE, ...change })).rejects.toMatchObject({
      name: 'SdkConfigError',
      message: expect.stringContaining(`getOrCreateChannel ${message}`) as string,
    });
    expect(api.requests).toEqual([]);
  });
});
