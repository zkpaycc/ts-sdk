import {
  createWalletClient,
  custom,
  isAddressEqual,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MERCHANT, makeEvmPayment } from '../../test/evm/payment.js';
import { WrongNetworkError } from '../errors.js';
import { schemeConstants } from './index.js';
import {
  detectEvmAtomicCapability,
  planEvmPayment,
  sendEvmPayment,
  type Eip1193Like,
  type EvmPaymentPlan,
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
    ['unsupported', { '0x1': { atomic: { status: 'ready' } } }],
    ['unsupported', null],
  ])('is %s for a wallet that answers %j', async (capability, answer) => {
    const wallet: Eip1193Like = { request: () => Promise.resolve(answer) };

    expect(await detectEvmAtomicCapability(wallet, MERCHANT, 84_532)).toBe(capability);
  });

  it('is unsupported for a wallet that does not know the question', async () => {
    const wallet: Eip1193Like = { request: () => Promise.reject(new Error('unknown method')) };

    expect(await detectEvmAtomicCapability(wallet, MERCHANT, 84_532)).toBe('unsupported');
  });
});

describe('sendEvmPayment', () => {
  const SENT_HASH: Hex = `0x${'cd'.repeat(32)}`;
  const BATCH_HASH: Hex = `0x${'ab'.repeat(32)}`;
  const CONFIRMED = { status: 200, receipts: [{ status: '0x1', transactionHash: BATCH_HASH }] };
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
    const provider: Eip1193Like = {
      request: ({ method }) => {
        requests.push(method);
        return Promise.resolve(answers[method]?.());
      },
    };
    return { provider, requests };
  }

  function send(plan: EvmPaymentPlan, provider: Eip1193Like, onSubmitted?: () => void) {
    const timing = { pollIntervalMs: 1, pollTimeoutMs: 20 };
    return sendEvmPayment({ plan, from: MERCHANT, provider, onSubmitted, ...timing });
  }

  it('reports a batch as submitted before it asks for the transaction', async () => {
    const { provider, requests } = walletOnBaseSepolia();

    const result = await send(batch, provider, () => {
      requests.push('onSubmitted');
    });

    expect(result).toEqual({ hash: BATCH_HASH, kind: 'eip5792-batch' });
    expect(requests).toEqual(['wallet_sendCalls', 'onSubmitted', 'wallet_getCallsStatus']);
  });

  it.each([5700, 5710, 5740, 5750, 5760, 4200, -32601])(
    'sends a plain transfer when the wallet refuses the batch with %i',
    async (code) => {
      const { provider } = walletOnBaseSepolia({
        wallet_sendCalls: () => Promise.reject(refusal(code)),
      });

      const result = await send(batch, provider);

      expect(result).toEqual({ hash: SENT_HASH, kind: 'plain-transfer' });
    },
  );

  it('asks for nothing else when the payer declines the batch', async () => {
    const { provider, requests } = walletOnBaseSepolia({
      wallet_sendCalls: () => Promise.reject(refusal(4001)),
    });

    await expect(send(batch, provider)).rejects.toMatchObject({ code: 4001 });
    expect(requests).toEqual(['wallet_sendCalls']);
  });

  it('asks a viem client only once to take a batch', async () => {
    const { provider, requests } = walletOnBaseSepolia({
      wallet_sendCalls: () => Promise.reject(new Error('connection lost')),
    });
    const walletClient = createWalletClient({ transport: custom(provider) });

    const sent = sendEvmPayment({ plan: batch, from: MERCHANT, walletClient });

    await expect(sent).rejects.toThrow('connection lost');
    expect(requests).toEqual(['wallet_sendCalls']);
  });

  it('asks again for the transaction when one answer is an error', async () => {
    const wallet_getCallsStatus = vi
      .fn()
      .mockRejectedValueOnce(refusal(5730))
      .mockResolvedValue(CONFIRMED);
    const { provider } = walletOnBaseSepolia({ wallet_getCallsStatus });

    expect(await send(batch, provider)).toEqual({ hash: BATCH_HASH, kind: 'eip5792-batch' });
  });

  it.each<readonly [string, Answers, string | undefined]>([
    [
      'does not know the status method',
      { wallet_getCallsStatus: () => Promise.reject(refusal(-32601)) },
      'batch-1',
    ],
    [
      'throws when it is asked for the status',
      {
        wallet_getCallsStatus: () => {
          throw refusal(4200);
        },
      },
      'batch-1',
    ],
    [
      'never says what became of it',
      { wallet_getCallsStatus: () => new Promise(() => undefined) },
      'batch-1',
    ],
    [
      'has not found the transaction in time',
      { wallet_getCallsStatus: () => ({ status: 100 }) },
      'batch-1',
    ],
    ['ran only a part of it', { wallet_getCallsStatus: () => ({ status: 600 }) }, 'batch-1'],
    ['does not name the batch', { wallet_sendCalls: () => ({}) }, undefined],
  ])('never pays again when the wallet took the batch and %s', async (_, change, batchId) => {
    const { provider, requests } = walletOnBaseSepolia(change);

    const sent = send(batch, provider);

    await expect(sent).rejects.toMatchObject({
      name: 'PaymentUnconfirmedError',
      code: 'PAYMENT_UNCONFIRMED',
      batchId,
    });
    expect(requests).not.toContain('eth_sendTransaction');
  });

  it('gives a batch a minute to get into a block', async () => {
    vi.useFakeTimers();
    let isMined = false;
    const { provider } = walletOnBaseSepolia({
      wallet_getCallsStatus: () => (isMined ? CONFIRMED : { status: 100 }),
    });

    const sent = sendEvmPayment({ plan: batch, from: MERCHANT, provider });
    await vi.advanceTimersByTimeAsync(59_000);
    isMined = true;
    await vi.advanceTimersByTimeAsync(1_000);

    expect(await sent).toMatchObject({ hash: BATCH_HASH });
  });

  it.each([
    ['the wallet gave the batch up', { status: 400 }],
    ['the batch was reverted', { ...CONFIRMED, status: 500 }],
    [
      'only the receipt says that it was reverted',
      { status: 200, receipts: [{ status: '0x0', transactionHash: BATCH_HASH }] },
    ],
  ])('says that nothing was paid when %s', async (_, answer) => {
    const { provider } = walletOnBaseSepolia({ wallet_getCallsStatus: () => answer });

    await expect(send(batch, provider)).rejects.toThrow('Batched wallet call failed with status');
  });

  it.each<readonly [string, () => EvmPaymentPlan, Answers]>([
    ['a single payment', () => single, {}],
    [
      'the transfer after a refused batch',
      () => batch,
      { wallet_sendCalls: () => Promise.reject(refusal(4200)) },
    ],
  ])('sends %s only on the network of the payment', async (_, planOf, change) => {
    const { provider, requests } = walletOnBaseSepolia({ ...change, eth_chainId: () => '0x1' });

    const sent = send(planOf(), provider);

    await expect(sent).rejects.toThrow(
      new WrongNetworkError('The wallet', 'eip155:84532', 'eip155:1'),
    );
    expect(requests).not.toContain('eth_sendTransaction');
  });
});
