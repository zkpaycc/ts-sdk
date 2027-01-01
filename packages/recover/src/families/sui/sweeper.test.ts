import type { SuiCoinObject } from '@zkpay/core';
import { createSuiGrpcReader } from '@zkpay/sdk/sui/grpc';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeSuiNode } from '../../../../sdk/test/sui/fake-node.js';
import { SUI, makeSuiPayment, type SuiPayment } from '../../../../sdk/test/sui/payment.js';
import type { SweepPlanOptions, Sweeper } from '../family.js';
import { createSweeper } from './sweeper.js';

function makeCoin(balance: bigint, index: number): SuiCoinObject {
  const coinObjectId = `0x${String(index + 1).padStart(64, '0')}`;
  return { coinObjectId, version: '1', digest: '11111111111111111111111111111111', balance };
}

describe('the plan for a payment on Sui', () => {
  let node: FakeSuiNode;
  let payment: SuiPayment;
  let coins: readonly SuiCoinObject[];
  let sweeper: Sweeper;

  beforeAll(async () => {
    node = await FakeSuiNode.start();
    payment = await makeSuiPayment(createSuiGrpcReader(node.url));
  });
  afterAll(() => {
    node.close();
  });
  beforeEach(() => {
    const reader = createSuiGrpcReader(node.url);
    sweeper = createSweeper(payment, { ...reader, listCoins: () => Promise.resolve(coins) });
  });

  async function plan(amounts: readonly bigint[], balance = 0n, options?: SweepPlanOptions) {
    coins = amounts.map(makeCoin);
    const inCoins = amounts.reduce((sum, amount) => sum + amount, 0n);
    const holding = {
      asset: SUI,
      balances: [
        { asset: SUI, amount: inCoins, form: 'coin-objects' },
        { asset: SUI, amount: balance, form: 'address-balance' },
      ],
    };
    const sweeps = await sweeper.plan([holding], `0x${'1'.repeat(64)}`, options);
    return sweeps.map(({ summary }) => summary.assets[0]?.amount);
  }

  it('moves everything in one transaction', async () => {
    expect(await plan([30n, 10n, 20n], 5n)).toEqual([65n]);
  });

  it('takes another transaction for each further 500 coins, the largest first', async () => {
    const amounts = [...Array.from({ length: 501 }, () => 2n), 1_000n];
    expect(await plan(amounts)).toEqual([1_998n, 4n]);
  });

  it('leaves coins of one unit alone next to larger ones', async () => {
    expect(await plan([30n, 1n, 1n])).toEqual([30n]);
  });

  it('takes coins of one unit when there is nothing else', async () => {
    expect(await plan([1n, 1n, 1n])).toEqual([3n]);
  });

  describe('that somebody else forwards too', () => {
    const contested = { isContested: true };

    it('doubles the number of coins with each transaction, the largest first', async () => {
      const amounts = [1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n].map((unit) => unit * 10n);
      expect(await plan(amounts, 0n, contested)).toEqual([90n, 80n + 70n, 60n + 50n + 40n + 30n, 20n + 10n]);
    });

    it('moves the address balance alone', async () => {
      expect(await plan([30n, 20n], 5n, contested)).toEqual([5n, 30n, 20n]);
    });

    it('moves no single unit of the address balance alone, because the contract leaves it', async () => {
      expect(await plan([30n, 20n], 1n, contested)).toEqual([31n, 20n]);
    });

    it('takes coins of one unit together, because one alone stays', async () => {
      expect(await plan([1n, 1n, 1n], 0n, contested)).toEqual([3n]);
    });
  });
});
