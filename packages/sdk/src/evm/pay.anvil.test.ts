import { createWalletClient, http, type Address, type Hex, type Log } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Anvil, FUNDED_ACCOUNT, FUNDED_WALLET, HAS_ANVIL } from '../../test/evm/anvil.js';
import { MERCHANT, makeEvmPayment, tokenAsset } from '../../test/evm/payment.js';
import { schemeConstants } from './index.js';
import {
  decodeEvmPaymentReceipt,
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

  it('moves a token to the payment address when the wallet refuses the batch', async () => {
    const asset = tokenAsset(token);
    const payment = await newEvmPayment(asset.raw === null ? undefined : asset.raw);
    const amount = 1_000_000n;
    await chain.mint(token, FUNDED_WALLET.address, amount);
    const plan = planEvmPayment({
      id: payment.id,
      anchor: payment.anchor,
      amount,
      atomicSupport: 'supported',
    });
    const provider: Eip1193Like = {
      request: async ({ method, params }) => {
        if (method === 'wallet_sendCalls') {
          throw new Error('unsupported', { cause: { code: 5700 } });
        }
        if (method !== 'eth_sendTransaction') return chain.request(method);
        const [transaction] = params as [{ to: Address; data: Hex }];
        return (await chain.transact({ from: FUNDED_WALLET.address, ...transaction })).transactionHash;
      },
    };

    const { kind } = await sendEvmPayment({ plan, from: FUNDED_WALLET.address, provider });

    expect(plan.kind).toBe('eip5792-batch');
    expect(kind).toBe('plain-transfer');
    expect(await chain.tokenBalance(token, payment.deposit.address)).toBe(amount);
  });

  it('pays from a viem client that signs with its own key', async () => {
    const payer = privateKeyToAccount(generatePrivateKey());
    const amount = 100_000n;
    await chain.transact({ to: payer.address, value: 10n ** 18n });
    const destBefore = await chain.coinBalance(MERCHANT);
    const payment = await newEvmPayment();
    const plan = planEvmPayment({ id: payment.id, anchor: payment.anchor, amount });
    const walletClient = createWalletClient({ account: payer, transport: http(chain.url) });

    const { kind } = await sendEvmPayment({ plan, from: payer.address, walletClient });

    expect(kind).toBe('direct-native');
    expect((await chain.coinBalance(MERCHANT)) - destBefore).toBe(amount - amount / 200n);
  });
});
