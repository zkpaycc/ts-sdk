import { createWalletClient, http, isAddressEqual, type Address, type Hex, type Log } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Anvil, FUNDED_ACCOUNT, FUNDED_WALLET, HAS_ANVIL } from '../../test/evm/anvil.js';
import { MERCHANT, makeEvmPayment, tokenAsset } from '../../test/evm/payment.js';
import { schemeConstants } from './index.js';
import {
  decodeEvmPaymentReceipt,
  detectEvmAtomicCapability,
  planEvmPayment,
  sendEvmPayment,
  type Eip1193Like,
} from './pay.js';

const { factory, treasury } = schemeConstants();

let nextNonce = 100;
function newEvmPayment(asset?: Uint8Array) {
  nextNonce += 1;
  return makeEvmPayment({
    destination: MERCHANT,
    nonce: new Uint8Array(16).fill(nextNonce),
    ...(asset === undefined ? {} : { asset }),
  });
}

describe.skipIf(!HAS_ANVIL)('EVM atomic pay on Anvil', () => {
  let chain: Anvil;
  let token: Address;

  beforeAll(async () => {
    chain = await Anvil.start();
    await chain.deployFactory();
    token = await chain.deployToken();
  });
  afterAll(() => chain.stop());

  it('settles native ETH in one payNative transaction with zero balance on deposit', async () => {
    const payment = await newEvmPayment();
    const amount = 10_000_000_000_000_000n;
    const destBefore = await chain.coinBalance(MERCHANT);
    const treasuryBefore = await chain.coinBalance(treasury);

    const plan = planEvmPayment({ id: payment.id, anchor: payment.anchor, amount });
    expect(plan.kind).toBe('direct-native');
    expect(plan.executionMode).toBe('direct-settle');

    const firstCall = plan.calls[0];
    if (firstCall === undefined) throw new Error('missing call');
    const receipt = await chain.transact({
      from: FUNDED_ACCOUNT,
      to: firstCall.to,
      data: firstCall.data,
      value: firstCall.value,
    });
    expect(receipt.status).toBe('0x1');
    expect(await chain.coinBalance(payment.deposit.address)).toBe(0n);
    expect((await chain.coinBalance(MERCHANT)) - destBefore).toBe(amount - amount / 200n);
    expect((await chain.coinBalance(treasury)) - treasuryBefore).toBe(amount / 200n);

    const decoded = decodeEvmPaymentReceipt(receipt.logs as unknown as Log[], {
      factory: factory as Address,
      deposit: payment.deposit.address as Address,
      digest: plan.digest,
    });
    expect(decoded.transfers).toEqual([
      { to: payment.deposit.address, asset: null, amount },
    ]);
    expect(decoded.settlements).toEqual([
      {
        kind: 'swept',
        deposit: payment.deposit.address,
        asset: null,
        merchantAmount: amount - amount / 200n,
        feeAmount: amount / 200n,
        feeTo: 'treasury',
      },
    ]);
  });

  it('falls back to plain-transfer when amount <= 1', async () => {
    const payment = await newEvmPayment();
    const plan = planEvmPayment({ id: payment.id, anchor: payment.anchor, amount: 1n });
    expect(plan.kind).toBe('plain-transfer');
    expect(plan.executionMode).toBe('plain-transfer');
    expect(isAddressEqual(plan.calls[0]?.to as Address, payment.deposit.address as Address)).toBe(
      true,
    );
  });

  it('avoids payNative when native priorDepositBalance > 0n', async () => {
    const payment = await newEvmPayment();
    const plainPlan = planEvmPayment({
      id: payment.id,
      anchor: payment.anchor,
      amount: 100_000n,
      priorDepositBalance: 1n,
      atomicSupport: 'unsupported',
    });
    expect(plainPlan.kind).toBe('plain-transfer');
    expect(isAddressEqual(plainPlan.calls[0]?.to as Address, payment.deposit.address as Address)).toBe(true);

    const batchPlan = planEvmPayment({
      id: payment.id,
      anchor: payment.anchor,
      amount: 100_000n,
      priorDepositBalance: 50n,
      atomicSupport: 'supported',
    });
    expect(batchPlan.kind).toBe('eip5792-batch');
    expect(batchPlan.calls).toHaveLength(2);
    expect(isAddressEqual(batchPlan.calls[0]?.to as Address, payment.deposit.address as Address)).toBe(true);
    expect(isAddressEqual(batchPlan.calls[1]?.to as Address, factory as Address)).toBe(true);
  });

  it('supports EIP-5792 batching, pre-submission fallback on 5700/-32601, and rethrows 4001', async () => {
    const asset = tokenAsset(token);
    const payment = await newEvmPayment(asset.raw === null ? undefined : asset.raw);
    const amount = 1_000_000n;
    await chain.mint(token, FUNDED_WALLET.address, amount * 4n);

    const plan = planEvmPayment({
      id: payment.id,
      anchor: payment.anchor,
      amount,
      atomicSupport: 'supported',
    });
    expect(plan.kind).toBe('eip5792-batch');
    expect(plan.executionMode).toBe('direct-settle');
    expect(plan.calls).toHaveLength(2);

    const capProvider: Eip1193Like = {
      request: () => Promise.resolve({ '0x7a69': { atomic: { status: 'ready' } } }),
    };
    expect(await detectEvmAtomicCapability(capProvider, FUNDED_WALLET.address, 31_337)).toBe(
      'ready',
    );

    const batchHash = `0x${'ab'.repeat(32)}`;
    const batchProvider: Eip1193Like = {
      request: ({ method }) => {
        if (method === 'wallet_sendCalls') return Promise.resolve({ id: 'batch-1' });
        if (method === 'wallet_getCallsStatus') {
          return Promise.resolve({ status: 200, receipts: [{ transactionHash: batchHash }] });
        }
        return Promise.reject(new Error(`unexpected ${method}`));
      },
    };
    const batchRes = await sendEvmPayment({
      plan,
      from: FUNDED_WALLET.address,
      chainId: 31_337,
      provider: batchProvider,
      pollIntervalMs: 1,
    });
    expect(batchRes).toEqual({ hash: batchHash, kind: 'eip5792-batch' });

    const fallbackHashes: Hex[] = [];
    const fallbackProvider: Eip1193Like = {
      request: async ({ method, params }) => {
        if (method === 'wallet_sendCalls') {
          throw new Error('unsupported', { cause: { code: 5700 } });
        }
        if (method === 'eth_sendTransaction') {
          const [tx] = params as [{ to: Address; data: Hex }];
          const r = await chain.transact({ from: FUNDED_WALLET.address, to: tx.to, data: tx.data });
          fallbackHashes.push(r.transactionHash);
          return r.transactionHash;
        }
        throw new Error(`unexpected ${method}`);
      },
    };
    const fbRes = await sendEvmPayment({
      plan,
      from: FUNDED_WALLET.address,
      chainId: 31_337,
      provider: fallbackProvider,
    });
    expect(fbRes.kind).toBe('plain-transfer');
    expect(fallbackHashes).toContain(fbRes.hash);

    const rejectProvider: Eip1193Like = {
      request: () =>
        Promise.reject(Object.assign(new Error('rejected'), { code: 4001 })),
    };
    await expect(
      sendEvmPayment({
        plan,
        from: FUNDED_WALLET.address,
        chainId: 31_337,
        provider: rejectProvider,
      }),
    ).rejects.toThrow('rejected');

    const walletClient = createWalletClient({
      account: privateKeyToAccount(FUNDED_WALLET.key),
      transport: http(chain.url),
    });
    const nativePayment = await newEvmPayment();
    const nativePlan = planEvmPayment({
      id: nativePayment.id,
      anchor: nativePayment.anchor,
      amount: 100_000n,
    });
    const wcRes = await sendEvmPayment({
      plan: nativePlan,
      from: FUNDED_WALLET.address,
      chainId: 31_337,
      walletClient,
    });
    expect(wcRes.kind).toBe('direct-native');
    expect(wcRes.hash).toMatch(/^0x[0-9a-f]{64}$/);
  });
});
