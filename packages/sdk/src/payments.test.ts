import { decodeId, encodeId } from '@zkpay/core';
import { hexToBytes } from '@zkpay/core/bytes';
import { NETWORKS } from '@zkpay/registry';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeApi, refusal, type ApiReply } from '../test/api/fake-api.js';
import { renderPayment } from '../test/api/render-payment.js';
import { eip155Adapter } from '@zkpay/chains/evm';
import { startEvmNode } from '../../chains/test/evm/fake-node.js';
import type { JsonRpcServer } from '../test/json-rpc-server.js';
import { FOREIGN_WALLET, WALLETS, withStatus } from '../test/merchant.js';
import { anchorFromRegistry } from './anchors.js';
import {
  createZkpay,
  type CreatePaymentParams,
  type Payment,
  type TransportError,
  type ZkpayClient,
  type ZkpayConfig,
} from './index.js';

const USDC: CreatePaymentParams = {
  network: 'base-sepolia',
  asset: 'USDC',
  amount: '25000000',
};
const EXPIRY = new Date('2036-01-31T12:00:00Z');
const AT_ONCE = { 'retry-after': '0' };
const BUSY: ApiReply = { ...refusal(503, 'service_unavailable'), headers: AT_ONCE };

describe('payments', () => {
  let api: FakeApi;
  let zkpay: ZkpayClient;

  beforeEach(async () => {
    api = await FakeApi.start();
    zkpay = connect();
  });
  afterEach(() => {
    vi.useRealTimers();
    api.close();
  });

  function connect(config: Partial<ZkpayConfig> = {}): ZkpayClient {
    return createZkpay({ apiKey: 'zk_test_1', baseUrl: api.url, ...config });
  }

  function connectAnon(config: Partial<ZkpayConfig> = {}): ZkpayClient {
    return createZkpay({ baseUrl: api.url, ...config });
  }

  async function mint(params = USDC): Promise<Payment> {
    const { id, deposit } = await zkpay.createPaymentId({
      ...params,
      destination: params.network.startsWith('solana')
        ? WALLETS.solana
        : params.network.startsWith('sui')
          ? WALLETS.sui
          : WALLETS.evm,
    });
    return renderPayment(id, deposit.address);
  }

  describe('createPayment', () => {
    it('creates a payment from terms when apiKey is set and returns it with its checkout link', async () => {
      const { payment, checkoutUrl } = await zkpay.createPayment({
        ...USDC,
        referenceId: 'ORD-4411',
        metadata: { cart: '4411' },
        redirectUrl: 'https://shop.example/thanks',
        cancelUrl: 'https://shop.example/cart',
        returnOn: 'detected',
        autoRedirectSeconds: 5,
        webhookUrl: 'https://shop.example/hook',
      });

      expect(api.payments.get(payment.id)).toEqual(payment);
      expect(checkoutUrl).toBe(`https://pay.zkpay.cc/p/${payment.id}`);
      expect(api.requests).toMatchObject([
        {
          method: 'POST',
          path: '/v2/payments',
          headers: {
            authorization: 'Bearer zk_test_1',
            'idempotency-key': expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
          },
          body: {
            network: NETWORKS.BASE_SEPOLIA,
            asset: `${NETWORKS.BASE_SEPOLIA}/erc20:0x036cbd53842c5426634e7929541ec2318f3dcf7e`,
            amount: '25000000',
            reference_id: 'ORD-4411',
            metadata: { cart: '4411' },
            redirect_url: 'https://shop.example/thanks',
            cancel_url: 'https://shop.example/cart',
            return_on: 'detected',
            auto_redirect_seconds: 5,
            webhook_url: 'https://shop.example/hook',
          },
        },
      ]);
      expect(api.requests[0]?.body).not.toHaveProperty('destination');
      expect(api.requests[0]?.body).not.toHaveProperty('id');
    });

    it('rejects destination when apiKey is set before calling the API', async () => {
      await expect(zkpay.createPayment({ ...USDC, destination: WALLETS.evm })).rejects.toMatchObject({
        name: 'SdkConfigError',
        message: expect.stringContaining('destination cannot be passed when apiKey is set') as string,
      });
      expect(api.requests).toEqual([]);
    });

    it('requires destination when apiKey is not set', async () => {
      await expect(connectAnon().createPayment(USDC)).rejects.toMatchObject({
        name: 'SdkConfigError',
        message: expect.stringContaining('destination is required when apiKey is not set') as string,
      });
      expect(api.requests).toEqual([]);
    });

    it('sends nothing for optional fields left out on terms mode', async () => {
      await zkpay.createPayment(USDC);

      expect(Object.keys(api.requests[0]?.body as object).sort()).toEqual([
        'amount',
        'asset',
        'network',
      ]);
    });

    it('mints locally and sends the kind and webhook URL of an anonymous payment', async () => {
      const anonymous = connectAnon();
      const webhookUrl = 'https://shop.example/zkpay';

      const { payment } = await anonymous.createPayment({
        ...USDC,
        destination: WALLETS.evm,
        kind: 'per_customer',
        webhookUrl,
      });

      expect(api.requests[0]?.headers).not.toHaveProperty('authorization');
      expect(api.requests[0]?.headers).toHaveProperty('idempotency-key', payment.digest);
      expect(api.requests[0]?.body).toMatchObject({
        id: payment.id,
        deposit_address: payment.deposit_address,
        kind: 'per_customer',
        webhook_url: webhookUrl,
      });
    });

    it('creates another payment on every call, also with the same reference', async () => {
      const first = await zkpay.createPayment({ ...USDC, referenceId: 'ORD-1' });
      const second = await zkpay.createPayment({ ...USDC, referenceId: 'ORD-1' });

      expect(second.payment.id).not.toBe(first.payment.id);
      expect(second.payment.deposit_address).not.toBe(first.payment.deposit_address);
    });

    it('sends the same payment again when the first answer is lost (anonymous)', async () => {
      api.intercept = () => (api.requests.length === 1 ? 'connection lost' : undefined);

      const { payment } = await connectAnon().createPayment({ ...USDC, destination: WALLETS.evm });

      expect(api.requests.map(({ body }) => (body as Payment).id)).toEqual([payment.id, payment.id]);
      expect(api.payments.size).toBe(1);
    });

    it('retries terms-mode POST with the same idempotency key when the first answer is lost', async () => {
      api.intercept = () => (api.requests.length === 1 ? 'connection lost' : undefined);

      await zkpay.createPayment(USDC);

      expect(api.requests).toHaveLength(2);
      expect(api.requests[0]?.headers['idempotency-key']).toBe(
        api.requests[1]?.headers['idempotency-key'],
      );
    });

    it.each<[string, ApiReply, string]>([
      ['the API never answers', 'connection lost', 'TransportError'],
      ['the API stays down', BUSY, 'ZkpayApiError'],
      ['a proxy answers', { status: 502, body: '<html>', headers: AT_ONCE }, 'TransportError'],
      ['the answer cannot be read', { body: { id: 'zkpay1' } }, 'TransportError'],
    ])('names the payment that may exist when %s (anonymous)', async (_label, reply, name) => {
      api.intercept = () => reply;

      const created = connectAnon().createPayment({ ...USDC, destination: WALLETS.evm });

      await expect(created).rejects.toMatchObject({
        name,
        message: expect.stringContaining('look for it with getPayment(error.paymentId)') as string,
        paymentId: expect.stringMatching(/^zkpay1/) as string,
        idempotencyKey: undefined,
      });
      const { paymentId } = (await created.catch((err: unknown) => err)) as { paymentId: string };
      expect(new Set(api.requests.map(({ body }) => (body as Payment).id))).toEqual(
        new Set([paymentId]),
      );
    });

    it('sends the idempotency key of the merchant', async () => {
      await zkpay.createPayment({ ...USDC, idempotencyKey: 'ORD-4411' });

      expect(api.requests).toHaveLength(1);
      expect(api.requests[0]?.headers['idempotency-key']).toBe('ORD-4411');
      expect(api.requests[0]?.body).not.toHaveProperty('idempotencyKey');
    });

    it.each(['7', 'order 4411', '~'.repeat(255)])('takes the key %j', async (idempotencyKey) => {
      await zkpay.createPayment({ ...USDC, idempotencyKey });

      expect(api.requests[0]?.headers['idempotency-key']).toBe(idempotencyKey);
    });

    it.each<unknown>(['', 'a'.repeat(256), 'Größe', 'two\nlines', ' ORD-1', 'ORD-1 ', null, 42, {}])(
      'refuses the idempotency key %j before it asks the API',
      async (idempotencyKey) => {
        const params = { ...USDC, idempotencyKey } as CreatePaymentParams;
        await expect(zkpay.createPayment(params)).rejects.toMatchObject({
          name: 'SdkConfigError',
          message:
            'idempotencyKey must be 1 to 255 printable ASCII characters, without a space at either end',
        });
        expect(api.requests).toEqual([]);
      },
    );

    it('refuses an idempotency key without an account, because each call mints another id', async () => {
      const params = { ...USDC, destination: WALLETS.evm, idempotencyKey: 'ORD-4411' };

      await expect(connectAnon().createPayment(params)).rejects.toMatchObject({
        name: 'SdkConfigError',
        message: expect.stringContaining('idempotencyKey needs an apiKey') as string,
      });
      expect(api.requests).toEqual([]);
    });

    it('asks the API for nothing on a contract that is closed, also when the config names it', async () => {
      const snapshot = withStatus(NETWORKS.BASE_SEPOLIA, 'recovery-only');
      const anchor = anchorFromRegistry(snapshot, 'eip155', 1, NETWORKS.BASE_SEPOLIA);
      const zkpay = connect({ snapshot, anchorOverrides: { 'base-sepolia': anchor } });

      await expect(zkpay.createPayment(USDC)).rejects.toThrow(
        'The contract that anchorOverrides names on Base Sepolia is closed for new payments',
      );
      expect(api.requests).toEqual([]);
    });

    it("passes the API's refusal on as it is", async () => {
      api.intercept = () => refusal(422, 'scheme_issuance_closed');

      await expect(zkpay.createPayment(USDC)).rejects.toMatchObject({
        name: 'ZkpayApiError',
        code: 'scheme_issuance_closed',
        status: 422,
      });
    });

    it('reports an answer without a payment', async () => {
      api.intercept = () => ({ body: {} });

      await expect(zkpay.createPayment(USDC)).rejects.toMatchObject({ name: 'TransportError' });
    });

    it.each<[string, ApiReply, object]>([
      ['the API never answers', 'connection lost', { name: 'TransportError' }],
      ['the API stays down', BUSY, { code: 'service_unavailable', status: 503, requestId: 'req_1' }],
      ['the answer cannot be read', { body: { id: 'zkpay1' } }, { name: 'TransportError' }],
    ])('names the key to call it with again when %s', async (_label, reply, error) => {
      api.intercept = () => reply;
      const lost = await zkpay.createPayment(USDC).catch((err: unknown) => err);

      expect(lost).toMatchObject({
        ...error,
        message: expect.stringContaining('error.idempotencyKey') as string,
        idempotencyKey: api.requests[0]?.headers['idempotency-key'],
      });
    });

    it('returns the payment of a call whose answers were all lost', async () => {
      api.tamper = (payment) => ({ ...payment, sequence: 'unreadable' });
      const lost = (await zkpay.createPayment(USDC).catch((err: unknown) => err)) as TransportError;
      api.tamper = (payment) => payment;
      const { idempotencyKey = '' } = lost;

      const { payment } = await zkpay.createPayment({ ...USDC, idempotencyKey });

      expect([...api.payments.keys()]).toEqual([payment.id]);
    });

    it('asks for the payment of an earlier call also after its price expired', async () => {
      const call = { ...USDC, quoteExpiry: EXPIRY, idempotencyKey: 'ORD-4411' };
      const first = await zkpay.createPayment(call);
      vi.useFakeTimers({ toFake: ['Date'], now: EXPIRY.getTime() + 1_000 });

      await expect(zkpay.createPayment(call)).resolves.toEqual(first);
    });

    it('refuses a payment that carries the referenceId of another order', async () => {
      api.tamper = ({ owner, ...payment }) => ({ ...payment, owner: { ...owner, reference_id: 'B' } });

      await expect(zkpay.createPayment({ ...USDC, referenceId: 'A' })).rejects.toMatchObject({
        name: 'DestinationMismatchError',
        field: 'reference_id',
      });
    });

    it('refuses another kind than the one that was asked for (anonymous)', async () => {
      api.tamper = (payment) => ({ ...payment, kind: 'single' });
      const params = { ...USDC, destination: WALLETS.evm, kind: 'per_customer' };

      await expect(connectAnon().createPayment(params)).rejects.toMatchObject({
        name: 'DestinationMismatchError',
        field: 'kind',
      });
    });

    it('refuses another payment than the one it minted (anonymous)', async () => {
      const other = await mint();
      api.tamper = () => other;

      await expect(
        connectAnon().createPayment({ ...USDC, destination: WALLETS.evm }),
      ).rejects.toMatchObject({
        name: 'DestinationMismatchError',
        field: 'id',
      });
    });

    it.each<[string, Partial<CreatePaymentParams>, Partial<CreatePaymentParams>]>([
      ['network', {}, { network: 'sepolia' }],
      ['asset', {}, { asset: 'ETH' }],
      ['amount', {}, { amount: '1' }],
      ['quote_expiry', { quoteExpiry: EXPIRY }, { quoteExpiry: new Date('2036-02-01T12:00:00Z') }],
      ['quote_expiry', { quoteExpiry: EXPIRY }, {}],
      ['quote_expiry', {}, { quoteExpiry: EXPIRY }],
    ])('refuses a payment with another %s than asked for: %j became %j', async (field, asked, got) => {
      const other = await mint({ ...USDC, ...got });
      api.tamper = () => other;

      await expect(zkpay.createPayment({ ...USDC, ...asked })).rejects.toMatchObject({
        name: 'DestinationMismatchError',
        field,
      });
    });

    it('refuses a payment of another kind than asked for', async () => {
      api.tamper = (payment) => ({ ...payment, kind: 'single' });

      await expect(
        zkpay.createPayment({ ...USDC, kind: 'per_customer' }),
      ).rejects.toMatchObject({ name: 'DestinationMismatchError', field: 'kind' });
    });

    it.each([
      ['with an account', {}],
      ['anonymous', { destination: WALLETS.evm }],
    ])('logs what the API warns about (%s)', async (_label, params) => {
      const isAnonymous = 'destination' in params;
      const warn = vi.fn();
      const message = 'Below 1 USDC the forward waits';
      api.tamper = (payment) => ({
        ...payment,
        warnings: [{ code: 'below_sweep_threshold', message }],
      });

      const client = (isAnonymous ? connectAnon : connect)({ logger: { warn } });
      const { payment } = await client.createPayment({ ...USDC, ...params, amount: '1' });

      expect(payment.warnings).toEqual([{ code: 'below_sweep_threshold', message }]);
      expect(warn.mock.calls).toEqual([[message, { code: 'below_sweep_threshold' }]]);
    });

    it.each<[string, Partial<CreatePaymentParams>]>([
      ['amout has no option', { amout: '1' } as Partial<CreatePaymentParams>],
      ['amount is undefined', { amount: undefined } as unknown as Partial<CreatePaymentParams>],
      ['quoteExpiry is in the past', { quoteExpiry: 1_600_000_000 }],
      ['quoteExpiry must be a Date', { quoteExpiry: Date.now() + 60_000 }],
    ])('refuses a mistake before it asks the API: %s', async (_message, change) => {
      const created = zkpay.createPayment({ ...USDC, ...change });

      await expect(created).rejects.toMatchObject({ name: 'SdkConfigError' });
      expect(api.requests).toEqual([]);
    });
  });

  describe('createPayment on a network with your own RPC (anonymous)', () => {
    const nodes: JsonRpcServer[] = [];

    afterEach(() => {
      for (const node of nodes.splice(0)) node.close();
    });

    async function connectNode(options: Parameters<typeof startEvmNode>[0]): Promise<string> {
      const node = await startEvmNode(options);
      nodes.push(node);
      return node.url;
    }

    it('never registers a payment to a wallet that refuses the coin', async () => {
      const rpcs = { 'base-sepolia': await connectNode({ takesNative: false }) };

      await expect(
        connectAnon({ rpcs }).createPayment({ ...USDC, destination: WALLETS.evm }),
      ).rejects.toMatchObject({
        name: 'DestinationRefusedError',
        code: 'destination_rejects_native',
        reason: 'destination_rejects_native',
        network: 'base-sepolia',
      });
      expect(api.requests).toEqual([]);
    });

    it('goes on when the RPC cannot tell, and logs why', async () => {
      const warn = vi.fn();
      const url = await connectNode({ chainId: 137 });
      const rpcs = { 'base-sepolia': url };

      const { payment } = await connectAnon({ rpcs, logger: { warn } }).createPayment({
        ...USDC,
        destination: WALLETS.evm,
      });

      expect(api.payments.has(payment.id)).toBe(true);
      expect(warn.mock.calls).toEqual([
        [
          'Your RPC could not check the destination',
          { network: 'base-sepolia', reason: `${url} serves eip155:137, not eip155:84532` },
        ],
      ]);
    });

    it('never tells a public RPC where the money goes', async () => {
      const global = vi.spyOn(globalThis, 'fetch');

      await connectAnon().createPayment({ ...USDC, destination: WALLETS.evm });

      expect(global.mock.calls.map(([url]) => url)).toEqual([`${api.url}/v2/payments`]);
      global.mockRestore();
    });
  });

  const TAMPERED: readonly [string, Partial<Payment>][] = [
    ['digest', { digest: '00'.repeat(32) }],
    ['ref', { ref: 'AAAAA-BBBBB' }],
    ['scheme', { scheme: 'eip155/2' }],
    ['network', { network: NETWORKS.BASE }],
    ['anchor', { anchor: `${NETWORKS.BASE_SEPOLIA}:${FOREIGN_WALLET}` }],
    ['destination', { destination: `${NETWORKS.BASE_SEPOLIA}:${FOREIGN_WALLET}` }],
    ['deposit_address', { deposit_address: FOREIGN_WALLET }],
    ['asset', { asset: `${NETWORKS.BASE_SEPOLIA}/slip44:60` }],
    ['amount', { amount: '1' }],
    ['quote_expiry', { quote_expiry: '2036-01-31T12:00:00Z' }],
  ];

  describe.each(TAMPERED)('an answer with another %s', (field, change) => {
    beforeEach(async () => {
      const payment = await mint();
      api.payments.set(payment.id, payment);
      api.tamper = (sent) => ({ ...sent, ...change });
    });

    const mismatch = { name: 'DestinationMismatchError', field };

    it('is refused by createPayment', async () => {
      await expect(zkpay.createPayment(USDC)).rejects.toMatchObject(mismatch);
    });

    it('is refused by getPayment', async () => {
      const [id = ''] = api.payments.keys();

      await expect(zkpay.getPayment(id)).rejects.toMatchObject(mismatch);
    });

    it('is no verified row in listPayments', async () => {
      const [id] = api.payments.keys();

      await expect(zkpay.listPayments()).resolves.toMatchObject({
        data: [],
        unverified: [{ id, error: mismatch }],
      });
    });
  });

  it('refuses a payment that goes through another contract, although it agrees with its own id', async () => {
    api.tamper = (sent) => {
      const { fields } = decodeId(sent.id);
      const id = encodeId({ ...fields, anchor: hexToBytes(FOREIGN_WALLET) });
      return renderPayment(id, sent.deposit_address);
    };

    await expect(zkpay.createPayment(USDC)).rejects.toMatchObject({
      name: 'DestinationMismatchError',
      field: 'anchor',
    });
  });

  it('never returns the checkout link of the API', async () => {
    api.tamper = (payment) => ({ ...payment, checkout_url: 'https://evil.example' });

    const { payment, checkoutUrl } = await zkpay.createPayment(USDC);
    const read = await zkpay.getPayment(payment.id);
    const { data } = await zkpay.listPayments();

    const ours = `https://pay.zkpay.cc/p/${payment.id}`;
    expect(checkoutUrl).toBe(ours);
    expect([payment, read, ...data].map(({ checkout_url: link }) => link)).toEqual([ours, ours, ours]);
  });

  describe('getPayment', () => {
    it.each<[string, (payment: Payment) => string]>([
      ['its id', ({ id }) => id],
      ['its id in capitals, as a QR code holds it', ({ id }) => id.toUpperCase()],
    ])('finds a payment by %s', async (_label, keyOf) => {
      const { payment } = await zkpay.createPayment(USDC);

      await expect(zkpay.getPayment(keyOf(payment))).resolves.toEqual(payment);
    });

    it.each(['', 'nonsense', '../merchants', 'b8'.repeat(32)])(
      'refuses "%s" before it asks the API',
      async (id) => {
        await expect(zkpay.getPayment(id)).rejects.toMatchObject({ name: 'IdError' });
        expect(api.requests).toEqual([]);
      },
    );

    it('refuses another payment to the same wallet', async () => {
      const asked = await mint();
      const other = await mint();
      api.payments.set(asked.id, asked);
      api.tamper = () => ({ ...other, amount_status: 'paid' });

      await expect(zkpay.getPayment(asked.id)).rejects.toMatchObject({
        name: 'DestinationMismatchError',
        field: 'id',
      });
    });

    it('reports a payment that the API does not have', async () => {
      const { id } = await mint();

      await expect(zkpay.getPayment(id)).rejects.toMatchObject({ code: 'not_found', status: 404 });
    });

    it.each([{}, null, [], 'ok'])('reports %j as no payment', async (body) => {
      const { id } = await mint();
      api.intercept = () => ({ body: JSON.stringify(body) });

      await expect(zkpay.getPayment(id)).rejects.toThrow('The zkpay API answered without a payment');
    });

    it.each([
      ['cancel_url', undefined],
      ['return_on', null],
      ['auto_redirect_seconds', '5'],
    ])('refuses a payment whose %s is %j', async (field, value) => {
      const { payment } = await zkpay.createPayment(USDC);
      api.tamper = (stored) => ({ ...stored, [field]: value });

      await expect(zkpay.getPayment(payment.id)).rejects.toThrow(
        `The zkpay API answered with a payment whose ${field} cannot be read`,
      );
    });

    it.each<[string, CreatePaymentParams]>([
      ['a native coin and any amount', { network: 'sepolia', asset: 'ETH' }],
      ['Solana', { network: 'solana-devnet', asset: 'USDC', amount: '5' }],
      ['Sui', { network: 'sui-testnet', asset: 'USDC', amount: '5' }],
      ['a price that ends', { ...USDC, quoteExpiry: new Date('2036-01-31T12:00:00Z') }],
    ])('returns a payment with %s', async (_label, params) => {
      const { payment } = await zkpay.createPayment(params);

      await expect(zkpay.getPayment(payment.id)).resolves.toEqual(payment);
    });

    it('keeps the fields and statuses that this version does not know', async () => {
      const { payment } = await zkpay.createPayment(USDC);
      const newer = { status: 'a_new_status', exceptions: ['forward_failed'], a_new_field: 1 };
      api.tamper = (sent) => ({ ...sent, ...newer });

      await expect(zkpay.getPayment(payment.id)).resolves.toEqual({ ...payment, ...newer });
    });

    it('still returns a payment after its contract was closed for new ones', async () => {
      const { payment } = await zkpay.createPayment(USDC);
      const snapshot = withStatus(NETWORKS.BASE_SEPOLIA, 'issuance-closed');

      await expect(connect({ snapshot }).getPayment(payment.id)).resolves.toEqual(payment);
      await expect(connect({ snapshot }).listPayments()).resolves.toMatchObject({ data: [payment] });
    });
  });

  describe('listPayments', () => {
    beforeEach(async () => {
      for (let i = 0; i < 3; i += 1) await zkpay.createPayment(USDC);
    });

    it('returns page after page', async () => {
      const first = await zkpay.listPayments({ limit: 2 });
      const second = await zkpay.listPayments({ limit: 2, cursor: first.nextCursor });

      expect([...first.data, ...second.data].map(({ id }) => id)).toEqual([...api.payments.keys()]);
      expect(second.nextCursor).toBeNull();
      expect(first.unverified).toEqual([]);
    });

    it.each([undefined, null])('starts at the first page when the cursor is %s', async (cursor) => {
      await expect(zkpay.listPayments({ cursor, limit: 1 })).resolves.toMatchObject({
        data: [{ id: [...api.payments.keys()][0] }],
      });
    });

    it('verifies historical payments to any valid destination after rotation', async () => {
      const { id, deposit } = await zkpay.createPaymentId({
        ...USDC,
        destination: FOREIGN_WALLET,
      });
      const historical = renderPayment(id, deposit.address);
      api.payments.set(historical.id, historical);

      const { data, unverified } = await zkpay.listPayments();

      expect(data.map((p) => p.id)).toContain(historical.id);
      expect(unverified).toEqual([]);
      await expect(zkpay.getPayment(historical.id)).resolves.toMatchObject({ id: historical.id });
    });

    it.each([{}, null])('sets a row without an id aside and logs it: %j', async (row) => {
      const warn = vi.fn();
      api.tamper = () => row;

      const { data, unverified } = await connect({ logger: { warn } }).listPayments({ limit: 1 });

      expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), { count: 1 });

      expect(data).toEqual([]);
      expect(unverified).toMatchObject([{ id: undefined, error: { name: 'TransportError' } }]);
    });

    it('sets no payment aside for a bug in the SDK', async () => {
      vi.spyOn(eip155Adapter, 'deriveDeposit').mockRejectedValueOnce(new TypeError('a bug'));

      await expect(zkpay.listPayments()).rejects.toThrow(new TypeError('a bug'));
    });

    it.each([0, -1, 1.5, Number.NaN])('refuses a limit of %s', async (limit) => {
      await expect(zkpay.listPayments({ limit })).rejects.toThrow('limit must be a whole number');
    });

    it('refuses a misspelled option', async () => {
      await expect(zkpay.listPayments({ page: 2 } as object)).rejects.toThrow(
        'listPayments has no option "page"',
      );
    });

    it('needs an apiKey', async () => {
      const anonymous = connectAnon();

      await expect(anonymous.listPayments()).rejects.toThrow('listPayments needs an apiKey');
    });

    it('reports an answer without payments', async () => {
      api.intercept = () => ({ body: {} });

      await expect(zkpay.listPayments()).rejects.toThrow('The zkpay API answered without payments');
    });
  });
});
