import { isAddressEqual, zeroAddress, type Address } from 'viem';
import { describe, expect, it } from 'vitest';
import { MERCHANT, makeEvmPayment } from '../../test/evm/payment.js';
import { schemeConstants } from './index.js';
import { planEvmPayment } from './pay.js';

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
      // sweep(destination, digest, [address(0)]) includes zeroAddress word in calldata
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
