import type { UnsignedSweep } from '@zkpay/core';
import type { SweepSimulation } from '@zkpay/sdk/evm/sweep';
import { describe, expect, it, vi } from 'vitest';
import { USDC, USDT, makeHolding, makeSweep, toStep } from '../../test/sweeps.js';
import type { Holding } from '../families/family.js';
import type { Money } from './money.js';
import { MOST_CONFLICTS, createPlanner } from './plan.js';

const CONFLICT: SweepSimulation = { ok: false, error: 'abort 3', conflict: true };
const FAILURE: SweepSimulation = { ok: false, error: 'frozen' };
const SUCCESS: SweepSimulation = { ok: true, outcome: null };
const HOLDINGS = [makeHolding(USDC, 100n), makeHolding(USDT, 100n)];

describe('createPlanner', () => {
  const planWith = async (
    sweepsOf: (holdings: readonly Holding[]) => readonly UnsignedSweep[],
    simulate: (sweep: UnsignedSweep) => SweepSimulation,
    left: Money = { holdings: [], unread: [] },
  ) => {
    const readMoney = vi.fn(() => Promise.resolve(left));
    const sweeper = {
      plan: (holdings: readonly Holding[]) => Promise.resolve(sweepsOf(holdings)),
      simulate: (sweep: UnsignedSweep) => Promise.resolve(simulate(sweep)),
    };
    const plan = await createPlanner(sweeper, '0xsender', readMoney).plan(HOLDINGS);
    return { plan, readMoney };
  };
  const oneEach = (holdings: readonly Holding[]) =>
    holdings.map(({ asset, balances }) => makeSweep(balances[0]?.amount ?? 0n, asset));

  it('takes each sweep that would move money', async () => {
    const { plan } = await planWith(oneEach, () => SUCCESS);

    expect(plan).toEqual({ steps: oneEach(HOLDINGS).map(toStep), leftOut: [] });
  });

  it('leaves out an asset that nothing would move, and says why', async () => {
    const { plan } = await planWith(oneEach, ({ summary }) =>
      summary.assets[0]?.asset === USDT ? FAILURE : SUCCESS,
    );

    expect(plan.steps).toEqual([toStep(makeSweep(100n, USDC))]);
    expect(plan.leftOut).toEqual([{ asset: USDT, reason: 'dry-run-failed', detail: 'frozen' }]);
  });

  it('plans the assets of a shared transaction one by one when it fails', async () => {
    const shared = (holdings: readonly Holding[]) => [
      makeSweep(100n, ...holdings.map(({ asset }) => asset)),
    ];
    const { plan } = await planWith(shared, ({ summary }) =>
      summary.assets.some(({ asset }) => asset === USDT) ? FAILURE : SUCCESS,
    );

    expect(plan.steps).toEqual([toStep(makeSweep(100n, USDC))]);
    expect(plan.leftOut).toEqual([{ asset: USDT, reason: 'dry-run-failed', detail: 'frozen' }]);
  });

  describe('when somebody else swept a part in the meantime', () => {
    const twoParts = (holdings: readonly Holding[]) =>
      holdings.flatMap(({ asset, balances }) => {
        const amount = balances[0]?.amount ?? 0n;
        return amount === 100n && asset === USDC
          ? [makeSweep(60n, asset), makeSweep(40n, asset)]
          : [makeSweep(amount, asset)];
      });
    const isTaken = ({ summary }: UnsignedSweep) => summary.assets[0]?.amount === 40n;

    it('reads that asset again and replaces all of its sweeps', async () => {
      const left = { holdings: [makeHolding(USDC, 75n)], unread: [] };
      const { plan, readMoney } = await planWith(
        twoParts,
        (sweep) => (isTaken(sweep) ? CONFLICT : SUCCESS),
        left,
      );

      expect(readMoney).toHaveBeenCalledExactlyOnceWith([USDC]);
      expect(plan).toEqual({
        steps: [toStep(makeSweep(100n, USDT)), toStep(makeSweep(75n, USDC))],
        leftOut: [],
      });
    });

    it('needs no sweep for an asset that is gone', async () => {
      const { plan } = await planWith(twoParts, (sweep) => (isTaken(sweep) ? CONFLICT : SUCCESS));

      expect(plan).toEqual({ steps: [toStep(makeSweep(100n, USDT))], leftOut: [] });
    });

    it('names an asset that it cannot read again', async () => {
      const unread = [{ asset: USDC, reason: 'balance-unreadable', detail: 'timeout' }] as const;
      const { plan } = await planWith(
        twoParts,
        (sweep) => (isTaken(sweep) ? CONFLICT : SUCCESS),
        { holdings: [], unread },
      );

      expect(plan.leftOut).toEqual(unread);
    });

    it('gives up after a few conflicts and names the asset', async () => {
      const { plan, readMoney } = await planWith(
        (holdings) => oneEach(holdings.filter(({ asset }) => asset === USDC)),
        () => CONFLICT,
        { holdings: [makeHolding(USDC, 100n)], unread: [] },
      );

      expect(readMoney).toHaveBeenCalledTimes(MOST_CONFLICTS);
      expect(plan).toEqual({
        steps: [],
        leftOut: [{ asset: USDC, reason: 'dry-run-failed', detail: 'abort 3' }],
      });
    });
  });
});
