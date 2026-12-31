import { isAddressEqual, zeroAddress, type Address, type Hex } from 'viem';
import { beforeEach, describe, expect, it } from 'vitest';
import { MERCHANT, makeEvmPayment } from '../../test/evm/payment.js';
import { WrongNetworkError } from '../errors.js';
import { schemeConstants } from './index.js';
import { planEvmPayment, sendEvmPayment, type Eip1193Like, type EvmPaymentPlan } from './pay.js';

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

describe('sendEvmPayment', () => {
  const BASE_SEPOLIA = 84_532;
  const SENT_HASH: Hex = `0x${'cd'.repeat(32)}`;
  const BATCH_HASH: Hex = `0x${'ab'.repeat(32)}`;
  let batch: EvmPaymentPlan;
  let single: EvmPaymentPlan;

  beforeEach(async () => {
    const { id, anchor } = await makeEvmPayment({ destination: MERCHANT });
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

  function refusal(code: number): Error {
    return Object.assign(new Error(`refused with ${String(code)}`), { code });
  }

  /** Is on Base Sepolia and takes batches, unless a test changes an answer. */
  function fakeWallet(change: Readonly<Record<string, unknown>> = {}) {
    const answers: Readonly<Record<string, unknown>> = {
      eth_chainId: '0x14a34',
      eth_sendTransaction: SENT_HASH,
      wallet_sendCalls: { id: 'batch-1' },
      wallet_getCallsStatus: { status: 200, receipts: [{ transactionHash: BATCH_HASH }] },
      ...change,
    };
    const requests: string[] = [];
    const provider: Eip1193Like = {
      request: ({ method }) => {
        requests.push(method);
        const answer = answers[method];
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      },
    };
    return { provider, requests };
  }

  function send(plan: EvmPaymentPlan, provider: Eip1193Like, onSubmitted?: () => void) {
    const timing = { pollIntervalMs: 1, pollTimeoutMs: 5 };
    return sendEvmPayment({
      plan,
      from: MERCHANT,
      chainId: BASE_SEPOLIA,
      provider,
      onSubmitted,
      ...timing,
    });
  }

  it('reports a batch as submitted before it asks for the transaction', async () => {
    const { provider, requests } = fakeWallet();

    const result = await send(batch, provider, () => {
      requests.push('onSubmitted');
    });

    expect(result).toEqual({ hash: BATCH_HASH, kind: 'eip5792-batch' });
    expect(requests).toEqual(['wallet_sendCalls', 'onSubmitted', 'wallet_getCallsStatus']);
  });

  it.each([5700, 5740, 5750, 5760, 4200, -32601])(
    'sends a plain transfer when the wallet refuses the batch with %i',
    async (code) => {
      const { provider } = fakeWallet({ wallet_sendCalls: refusal(code) });

      const result = await send(batch, provider);

      expect(result).toEqual({ hash: SENT_HASH, kind: 'plain-transfer' });
    },
  );

  it.each([
    ['does not know the status method', { wallet_getCallsStatus: refusal(-32601) }, 'batch-1'],
    ['does not support the status method', { wallet_getCallsStatus: refusal(4200) }, 'batch-1'],
    ['has not found the transaction in time', { wallet_getCallsStatus: { status: 100 } }, 'batch-1'],
    ['does not name the batch', { wallet_sendCalls: {} }, undefined],
  ])('never pays again when the wallet took the batch and %s', async (_, change, batchId) => {
    const { provider, requests } = fakeWallet(change);

    const sent = send(batch, provider);

    await expect(sent).rejects.toMatchObject({
      name: 'PaymentUnconfirmedError',
      code: 'PAYMENT_UNCONFIRMED',
      batchId,
    });
    expect(requests).not.toContain('eth_sendTransaction');
  });

  it('says that nothing was paid when the wallet gave the batch up', async () => {
    const { provider } = fakeWallet({ wallet_getCallsStatus: { status: 400 } });

    await expect(send(batch, provider)).rejects.toThrow(
      'Batched wallet call failed with status 400',
    );
  });

  it.each([
    ['a single payment', () => single, {}],
    ['the transfer after a refused batch', () => batch, { wallet_sendCalls: refusal(4200) }],
  ])('sends %s only on the network of the payment', async (_, planOf, change) => {
    const { provider, requests } = fakeWallet({ ...change, eth_chainId: '0x1' });

    const sent = send(planOf(), provider);

    await expect(sent).rejects.toThrow(
      new WrongNetworkError('The wallet', 'eip155:84532', 'eip155:1'),
    );
    expect(requests).not.toContain('eth_sendTransaction');
  });
});
