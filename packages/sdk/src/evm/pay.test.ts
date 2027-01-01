import {
  createWalletClient,
  custom,
  fallback,
  isAddressEqual,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { MERCHANT, makeEvmPayment } from '../../test/evm/payment.js';
import { WrongNetworkError } from '../errors.js';
import { schemeConstants } from './index.js';
import {
  detectEvmAtomicCapability,
  planEvmPayment,
  sendEvmPayment,
  type Eip1193Like,
  type EvmCallSpec,
  type EvmPaymentPlan,
  type SendEvmPaymentOptions,
} from './pay.js';

const { factory } = schemeConstants();

describe('planEvmPayment native priorDepositBalance guard', () => {
  it('uses direct-native (payNative) when priorDepositBalance is omitted or 0n', async () => {
    const payment = await makeEvmPayment({ destination: MERCHANT });

    for (const priorDepositBalance of [undefined, 0n]) {
      const plan = planEvmPayment({
        id: payment.id,
        anchor: payment.anchor,
        amount: 100_000n,
        ...(priorDepositBalance === undefined ? {} : { priorDepositBalance }),
      });

      expect(plan.kind).toBe('direct-native');
      expect(plan.executionMode).toBe('direct-settle');
      expect(plan.calls).toHaveLength(1);
      expect(isAddressEqual(plan.calls[0]?.to as Address, factory as Address)).toBe(true);
    }
  });

  it('falls back to plain-transfer when native priorDepositBalance > 0n without atomic support', async () => {
    const payment = await makeEvmPayment({ destination: MERCHANT });

    const plan = planEvmPayment({
      id: payment.id,
      anchor: payment.anchor,
      amount: 100_000n,
      priorDepositBalance: 1n,
      atomicSupport: 'unsupported',
    });

    expect(plan.kind).toBe('plain-transfer');
    expect(plan.executionMode).toBe('plain-transfer');
    expect(plan.calls).toHaveLength(1);
    expect(isAddressEqual(plan.calls[0]?.to as Address, payment.deposit.address as Address)).toBe(
      true,
    );
    expect(plan.calls[0]?.value).toBe(100_000n);
  });

  it.each(['supported', 'ready'] as const)(
    'uses EIP-5792 batch [transfer, sweep([zeroAddress])] when native priorDepositBalance > 0n and atomicSupport is %s',
    async (atomicSupport) => {
      const payment = await makeEvmPayment({ destination: MERCHANT });

      const plan = planEvmPayment({
        id: payment.id,
        anchor: payment.anchor,
        amount: 100_000n,
        priorDepositBalance: 50n,
        atomicSupport,
      });

      expect(plan.kind).toBe('eip5792-batch');
      expect(plan.executionMode).toBe('direct-settle');
      expect(plan.asset).toBeNull();
      expect(plan.calls).toHaveLength(2);
      expect(isAddressEqual(plan.calls[0]?.to as Address, payment.deposit.address as Address)).toBe(
        true,
      );
      expect(plan.calls[0]?.value).toBe(100_000n);
      expect(isAddressEqual(plan.calls[1]?.to as Address, factory as Address)).toBe(true);
      expect(plan.calls[1]?.value).toBe(0n);
      expect(plan.calls[1]?.data.endsWith(zeroAddress.slice(2).padStart(64, '0'))).toBe(true);
    },
  );

  it('falls back to plain-transfer when native amount is 1n', async () => {
    const payment = await makeEvmPayment({ destination: MERCHANT });

    const plan = planEvmPayment({
      id: payment.id,
      anchor: payment.anchor,
      amount: 1n,
      priorDepositBalance: 0n,
      atomicSupport: 'supported',
    });

    expect(plan.kind).toBe('plain-transfer');
    expect(plan.executionMode).toBe('plain-transfer');
    expect(isAddressEqual(plan.calls[0]?.to as Address, payment.deposit.address as Address)).toBe(
      true,
    );
  });
});

describe('detectEvmAtomicCapability', () => {
  it.each([
    ['ready', { '0x14a34': { atomic: { status: 'ready' } } }],
    ['ready', { '0x14A34': { atomic: { status: 'ready' } } }],
    ['supported', { '0x0': { atomic: { status: 'supported' } } }],
    ['supported', { '0x0': { atomic: { status: 'supported' } }, '0x14a34': { paymasterService: {} } }],
    ['unsupported', { '0x0': { atomic: { status: 'ready' } }, '0x14a34': { atomic: { status: 'unsupported' } } }],
    ['unsupported', { '0x1': { atomic: { status: 'ready' } } }],
    ['unsupported', { capabilities: { atomic: { status: 'ready' } } }],
    ['unsupported', null],
  ])('is %s for a wallet that answers %j', async (capability, answer) => {
    const wallet: Eip1193Like = { request: () => Promise.resolve(answer) };

    expect(await detectEvmAtomicCapability(wallet, MERCHANT, 84_532)).toBe(capability);
  });

  it('is unsupported for a wallet that does not know the question', async () => {
    const wallet: Eip1193Like = { request: () => Promise.reject(new Error('unknown method')) };

    expect(await detectEvmAtomicCapability(wallet, MERCHANT, 84_532)).toBe('unsupported');
  });

  it('is unsupported for a wallet that never answers', async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const wallet: Eip1193Like = { request: () => new Promise(() => undefined) };

    const capability = detectEvmAtomicCapability(wallet, MERCHANT, 84_532);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await capability).toBe('unsupported');
  });
});

describe('sendEvmPayment', () => {
  const SENT_HASH: Hex = `0x${'cd'.repeat(32)}`;
  const BATCH_HASH: Hex = `0x${'ab'.repeat(32)}`;
  const PENDING = { status: 100 };
  const CONFIRMED = { status: 200, receipts: [{ status: '0x1', transactionHash: BATCH_HASH }] };
  const REVERTED = { status: '0x0', transactionHash: BATCH_HASH };
  const PAID_IN_BATCH = { hash: BATCH_HASH, kind: 'eip5792-batch' };
  const TWO_MINUTES = 120_000;
  let batch: EvmPaymentPlan;
  let single: EvmPaymentPlan;

  beforeEach(async () => {
    const { id, anchor } = await makeEvmPayment({ chainId: 84_532n });
    const amount = 100_000n;
    batch = planEvmPayment({
      id,
      anchor,
      amount,
      priorDepositBalance: 50n,
      atomicSupport: 'supported',
    });
    single = planEvmPayment({ id, anchor, amount });
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  type Answers = Readonly<Record<string, () => unknown>>;

  function refusal(code: number): Error {
    return Object.assign(new Error(`refused with ${String(code)}`), { code });
  }

  function walletOnBaseSepolia(change: Answers = {}) {
    const answers: Answers = {
      eth_chainId: () => '0x14a34',
      eth_sendTransaction: () => SENT_HASH,
      wallet_sendCalls: () => ({ id: 'batch-1' }),
      wallet_getCallsStatus: () => CONFIRMED,
      ...change,
    };
    const requests: string[] = [];
    const batches: unknown[] = [];
    const transactions: unknown[] = [];
    const provider: Eip1193Like = {
      request: ({ method, params }) => {
        requests.push(method);
        if (method === 'wallet_sendCalls') batches.push(params?.[0]);
        if (method === 'eth_sendTransaction') transactions.push(params?.[0]);
        return Promise.resolve(answers[method]?.());
      },
    };
    return { provider, requests, batches, transactions };
  }

  type Payer = Pick<SendEvmPaymentOptions, 'provider' | 'walletClient' | 'onSubmitted' | 'pollTimeoutMs'>;

  /** Lets the clock run until the payment has ended one way or the other. */
  async function send(plan: EvmPaymentPlan, payer: Payer, waitMs = TWO_MINUTES) {
    const sent = sendEvmPayment({ plan, from: MERCHANT, ...payer });
    sent.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(waitMs);
    return sent;
  }

  const viemClient = (provider: Eip1193Like) => ({
    walletClient: createWalletClient({ transport: custom(provider) }),
  });

  const toTransaction = ({ to, data }: EvmCallSpec) => ({
    chainId: '0x14a34',
    from: MERCHANT,
    to,
    data,
    value: '0x186a0',
  });

  describe.each([
    ['a provider', (provider: Eip1193Like) => ({ provider })],
    ['a viem client', viemClient],
  ])('with %s', (_, payerOf) => {
    it('sends exactly the planned call, on the network of the payment', async () => {
      const { provider, transactions } = walletOnBaseSepolia();

      const result = await send(single, payerOf(provider));

      expect(result).toEqual({ hash: SENT_HASH, kind: 'direct-native' });
      expect(transactions).toEqual(single.calls.map(toTransaction));
    });

    it('sends exactly the planned batch, on the network of the payment', async () => {
      const { provider, batches, transactions } = walletOnBaseSepolia();

      const result = await send(batch, payerOf(provider));

      expect(result).toEqual(PAID_IN_BATCH);
      const [transfer, sweep] = batch.calls;
      expect(batches).toEqual([
        {
          version: '2.0.0',
          chainId: '0x14a34',
          from: MERCHANT,
          atomicRequired: true,
          calls: [
            { to: transfer?.to, data: '0x', value: '0x186a0' },
            { to: sweep?.to, data: sweep?.data },
          ],
        },
      ]);
      expect(transactions).toEqual([]);
    });
  });

  it('reports a batch as submitted before it asks for the transaction', async () => {
    const { provider, requests } = walletOnBaseSepolia();

    const result = await send(batch, {
      provider,
      onSubmitted: () => {
        requests.push('onSubmitted');
      },
    });

    expect(result).toEqual(PAID_IN_BATCH);
    expect(requests).toEqual(['wallet_sendCalls', 'onSubmitted', 'wallet_getCallsStatus']);
  });

  it.each([5700, 5710, 5740, 5750, 5760, 4200, -32601, -32004])(
    'sends a plain transfer when the wallet refuses the batch with %i',
    async (code) => {
      const { provider, transactions } = walletOnBaseSepolia({
        wallet_sendCalls: () => Promise.reject(refusal(code)),
      });

      expect(await send(batch, { provider })).toEqual({ hash: SENT_HASH, kind: 'plain-transfer' });
      expect(transactions).toEqual([toTransaction(batch.fallback)]);
    },
  );

  it('finds the refusal inside the error that viem makes of it', async () => {
    const { provider } = walletOnBaseSepolia({
      wallet_sendCalls: () => Promise.reject(new Error('unsupported', { cause: refusal(5700) })),
    });

    expect(await send(batch, viemClient(provider))).toEqual({ hash: SENT_HASH, kind: 'plain-transfer' });
  });

  it('asks for nothing else when the payer declines the batch', async () => {
    const { provider, requests } = walletOnBaseSepolia({
      wallet_sendCalls: () => Promise.reject(refusal(4001)),
    });

    await expect(send(batch, { provider })).rejects.toMatchObject({ code: 4001 });
    expect(requests).toEqual(['wallet_sendCalls']);
  });

  it('asks a viem client only once to take a batch', async () => {
    const { provider, requests } = walletOnBaseSepolia({
      wallet_sendCalls: () => Promise.reject(new Error('connection lost')),
    });

    await expect(send(batch, viemClient(provider))).rejects.toThrow('connection lost');
    expect(requests).toEqual(['wallet_sendCalls']);
  });

  it.each<readonly [string, () => unknown]>([
    ['is an error', () => Promise.reject(refusal(5730))],
    ['gets lost', () => new Promise(() => undefined)],
    ['has null in place of the receipts', () => ({ status: 100, receipts: null })],
  ])('asks again for the transaction when one answer %s', async (_, firstAnswer) => {
    const wallet_getCallsStatus = vi.fn(() => CONFIRMED as unknown).mockImplementationOnce(firstAnswer);
    const { provider } = walletOnBaseSepolia({ wallet_getCallsStatus });

    expect(await send(batch, { provider })).toEqual(PAID_IN_BATCH);
  });

  it('gives a batch a minute to get into a block', async () => {
    const start = Date.now();
    const { provider } = walletOnBaseSepolia({
      wallet_getCallsStatus: () => (Date.now() < start + 59_500 ? PENDING : CONFIRMED),
    });

    expect(await send(batch, { provider })).toEqual(PAID_IN_BATCH);
  });

  it('looks once more when the page was stopped until after the deadline', async () => {
    const wallet_getCallsStatus = vi.fn(() => CONFIRMED as unknown).mockImplementationOnce(() => {
      vi.setSystemTime(Date.now() + TWO_MINUTES);
      return PENDING;
    });
    const { provider } = walletOnBaseSepolia({ wallet_getCallsStatus });

    expect(await send(batch, { provider })).toEqual(PAID_IN_BATCH);
  });

  it('waits for as long as the caller wants', async () => {
    const start = Date.now();
    const { provider } = walletOnBaseSepolia({
      wallet_getCallsStatus: () =>
        new Promise((resolve) => {
          setTimeout(resolve, 50, Date.now() < start + 90_000 ? PENDING : CONFIRMED);
        }),
    });

    expect(await send(batch, { provider, pollTimeoutMs: Infinity })).toEqual(PAID_IN_BATCH);
  });

  it.each<readonly [string, () => EvmPaymentPlan, Answers, string | undefined]>([
    [
      'a batch and does not know the status method',
      () => batch,
      { wallet_getCallsStatus: () => Promise.reject(refusal(-32601)) },
      'batch-1',
    ],
    [
      'a batch and throws when it is asked for the status',
      () => batch,
      {
        wallet_getCallsStatus: () => {
          throw refusal(4200);
        },
      },
      'batch-1',
    ],
    [
      'a batch and never says what became of it',
      () => batch,
      { wallet_getCallsStatus: () => new Promise(() => undefined) },
      'batch-1',
    ],
    [
      'a batch and has not found the transaction in time',
      () => batch,
      { wallet_getCallsStatus: () => PENDING },
      'batch-1',
    ],
    [
      'a batch and calls it reverted without a receipt, as MetaMask does after the payer sped it up',
      () => batch,
      { wallet_getCallsStatus: () => ({ status: 500 }) },
      'batch-1',
    ],
    ['a batch and ran only a part of it', () => batch, { wallet_getCallsStatus: () => ({ status: 600 }) }, 'batch-1'],
    ['a batch and does not name it', () => batch, { wallet_sendCalls: () => ({}) }, undefined],
    ['a transaction and does not name it', () => single, { eth_sendTransaction: () => null }, undefined],
  ])('does not know the outcome when the wallet took %s', async (_, planOf, change, batchId) => {
    const { provider, transactions } = walletOnBaseSepolia(change);
    const plan = planOf();

    await expect(send(plan, { provider })).rejects.toMatchObject({
      name: 'PaymentUnconfirmedError',
      code: 'PAYMENT_UNCONFIRMED',
      batchId,
    });
    expect(transactions).toHaveLength(plan === single ? 1 : 0);
  });

  it.each([
    ['the wallet gave the batch up', { status: 400 }],
    ['the batch was reverted', { status: 500, receipts: [REVERTED] }],
    ['only the receipt says that it was reverted', { status: 200, receipts: [REVERTED] }],
  ])('says that nothing was paid when %s', async (_, answer) => {
    const { provider } = walletOnBaseSepolia({ wallet_getCallsStatus: () => answer });

    await expect(send(batch, { provider })).rejects.toMatchObject({
      name: 'PaymentFailedError',
      code: 'PAYMENT_FAILED',
    });
  });

  it.each<readonly [string, () => EvmPaymentPlan, Answers]>([
    ['a single payment', () => single, {}],
    [
      'the transfer after a refused batch',
      () => batch,
      { wallet_sendCalls: () => Promise.reject(refusal(4200)) },
    ],
  ])('sends %s only on the network of the payment', async (_, planOf, change) => {
    const { provider, transactions } = walletOnBaseSepolia({ ...change, eth_chainId: () => '0x1' });

    await expect(send(planOf(), { provider })).rejects.toThrow(
      new WrongNetworkError('The wallet', 'eip155:84532', 'eip155:1'),
    );
    expect(transactions).toEqual([]);
  });

  it('gives up on a wallet that never says which network it is on', async () => {
    const { provider, transactions } = walletOnBaseSepolia({
      eth_chainId: () => new Promise(() => undefined),
    });

    await expect(send(single, { provider })).rejects.toMatchObject({ name: 'TransportError' });
    expect(transactions).toEqual([]);
  });

  it('hands on what the wallet said when it was asked for the transaction', async () => {
    const { provider } = walletOnBaseSepolia({
      wallet_getCallsStatus: () => Promise.reject(refusal(4200)),
    });

    await expect(send(batch, { provider })).rejects.toMatchObject({ cause: { code: 4200 } });
  });

  it('refuses a viem client that would ask a second transport after the wallet took a batch', async () => {
    const wallet = walletOnBaseSepolia({
      wallet_sendCalls: () => Promise.reject(new Error('the answer got lost')),
    });
    const node = walletOnBaseSepolia({ wallet_sendCalls: () => Promise.reject(refusal(-32601)) });
    const transport = fallback([custom(wallet.provider), custom(node.provider)]);

    await expect(
      send(batch, { walletClient: createWalletClient({ transport }) }),
    ).rejects.toMatchObject({ name: 'SdkConfigError' });
    expect([...wallet.requests, ...node.requests]).toEqual([]);
  });

  it('needs a wallet', async () => {
    await expect(send(single, {})).rejects.toMatchObject({ name: 'SdkConfigError' });
  });
});
