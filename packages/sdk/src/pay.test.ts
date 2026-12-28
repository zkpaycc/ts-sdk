import { describe, expect, it } from 'vitest';
import { makeEvmPayment, tokenAsset } from '../test/evm/payment.js';
import { FUNDED_WALLET } from '../test/evm/anvil.js';
import { pay, planPayment, readPaymentReceipt } from './pay.js';

describe('unified lazy @zkpay/sdk/pay', () => {
  it('plans EVM payments and downgrades executionMode when EIP-5792 falls back', async () => {
    const token = tokenAsset('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
    const payment = await makeEvmPayment({ ...(token.raw === null ? {} : { asset: token.raw }) });
    const unified = await planPayment({
      id: payment.id,
      anchor: payment.anchor,
      amount: 1_000_000n,
      evmAtomicSupport: 'supported',
    });
    expect(unified.family).toBe('eip155');
    expect(unified.executionMode).toBe('direct-settle');

    const res = await pay(unified, {
      from: FUNDED_WALLET.address,
      chainId: 31_337,
      provider: {
        request: ({ method }: { readonly method: string }) => {
          if (method === 'wallet_sendCalls') {
            return Promise.reject(Object.assign(new Error('not supported'), { code: 5700 }));
          }
          if (method === 'eth_sendTransaction') {
            return Promise.resolve(`0x${'11'.repeat(32)}`);
          }
          return Promise.reject(new Error(`unexpected ${method}`));
        },
      },
    });
    expect(res.executionMode).toBe('plain-transfer');
    expect(res.hash).toBe(`0x${'11'.repeat(32)}`);
  });

  it('decodes receipts uniformly through readPaymentReceipt', async () => {
    const receipt = await readPaymentReceipt('eip155', [], {
      factory: '0x42358db42e7968Bfe6B98Cf1DEe48ee8D6c101f7',
    });
    expect(receipt).toEqual({ family: 'eip155', credits: [], settlements: [] });
  });
});
