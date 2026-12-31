import { generateKeyPairSigner } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { makeEvmPayment, tokenAsset } from '../test/evm/payment.js';
import { FUNDED_WALLET } from '../test/evm/anvil.js';
import { SolanaCluster } from '../test/solana/cluster.js';
import { MERCHANT, makeSolanaPayment } from '../test/solana/payment.js';
import { schemeConstants as evmConstants } from './evm/index.js';
import { createSolanaRpcReader, schemeConstants as solanaConstants } from './solana/index.js';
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
          if (method === 'eth_chainId') return Promise.resolve('0x7a69');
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

  it('sends a Solana payment that was planned with the address of its sender', async () => {
    const cluster = await SolanaCluster.start();
    try {
      const rpc = createSolanaRpcReader(cluster.url);
      const signer = await generateKeyPairSigner();
      cluster.give(signer.address, 50_000_000n);
      cluster.give(solanaConstants().treasury, 1_000_000n);
      const { id, anchor } = await makeSolanaPayment(rpc);
      const amount = 2_000_000n;
      const sender = signer.address;
      const plan = await planPayment({ id, anchor, amount, sender, solanaRpc: rpc });

      const { executionMode } = await pay(plan, { signer, rpc });

      expect(executionMode).toBe('direct-settle');
      expect(cluster.coinBalance(MERCHANT)).toBe(1_990_000n);
    } finally {
      cluster.close();
    }
  });

  it('needs a sender and a node to plan a Solana payment', async () => {
    const cluster = await SolanaCluster.start();
    try {
      const solanaRpc = createSolanaRpcReader(cluster.url);
      const { id, anchor } = await makeSolanaPayment(solanaRpc);
      const payment = { id, anchor, amount: 2_000_000n };
      const needs = 'Solana payment planning requires sender and solanaRpc';

      await expect(planPayment({ ...payment, sender: MERCHANT })).rejects.toThrow(needs);
      await expect(planPayment({ ...payment, solanaRpc })).rejects.toThrow(needs);
    } finally {
      cluster.close();
    }
  });

  it('decodes receipts uniformly through readPaymentReceipt', async () => {
    const { factory } = evmConstants();
    const receipt = await readPaymentReceipt('eip155', [], { factory });
    expect(receipt).toEqual({ family: 'eip155', credits: [], settlements: [] });
  });
});
