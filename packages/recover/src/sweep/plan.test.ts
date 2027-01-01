import type { UnsignedSweep } from '@zkpay/core';
import type { SweepSimulation } from '@zkpay/sdk/evm/sweep';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { USDC, USDT, makeHolding, makeSweep, toStep } from '../../test/sweeps.js';
import type { Sweeper } from '../families/family.js';
import { createPlanner, touches, type Planner } from './plan.js';

const CONFLICT: SweepSimulation = { ok: false, error: 'abort 3', conflict: true };
const FAILURE: SweepSimulation = { ok: false, error: 'frozen' };
const SUCCESS: SweepSimulation = { ok: true, outcome: null };
const NO_RECORD = { asset: USDC, reason: 'no-record' } as const;
const NOTHING: SweepSimulation = { ok: true, outcome: { swept: [], unconfirmed: [NO_RECORD] } };
const MONEY = { holdings: [makeHolding(USDC, 100n), makeHolding(USDT, 100n)], unread: [] };
const usdc = makeSweep(100n, USDC);
const usdt = makeSweep(100n, USDT);

describe('createPlanner', () => {
  const sweepsOf = vi.fn<Sweeper['plan']>();
  const simulate = vi.fn<(sweep: UnsignedSweep) => SweepSimulation>();
  const readAgain = vi.fn<Parameters<typeof createPlanner>[2]>();
  let planner: Planner;

  beforeEach(() => {
    sweepsOf.mockReset().mockResolvedValue([usdc, usdt]);
    simulate.mockReset().mockReturnValue(SUCCESS);
    readAgain.mockReset();
    const sweeper = {
      plan: sweepsOf,
      simulate: (sweep: UnsignedSweep) => Promise.resolve(simulate(sweep)),
    };
    planner = createPlanner(sweeper, '0xsender', readAgain);
  });

  it('takes each sweep that would move money', async () => {
    expect(await planner.plan(MONEY)).toEqual({ steps: [usdc, usdt].map(toStep), leftOut: [] });
  });

  it('leaves out an asset that nothing would move, and says why', async () => {
    simulate.mockImplementation((sweep) => (sweep === usdt ? FAILURE : SUCCESS));

    expect(await planner.plan(MONEY)).toEqual({
      steps: [toStep(usdc)],
      leftOut: [{ asset: USDT, reason: 'dry-run-failed', detail: 'frozen' }],
    });
  });

  it('plans the assets of a shared transaction one by one when it fails', async () => {
    sweepsOf.mockImplementation((holdings) =>
      Promise.resolve([makeSweep(100n, ...holdings.map(({ asset }) => asset))]),
    );
    simulate.mockImplementation((sweep) => (touches(sweep, [USDT]) ? FAILURE : SUCCESS));

    expect(await planner.plan(MONEY)).toEqual({
      steps: [toStep(usdc)],
      leftOut: [{ asset: USDT, reason: 'dry-run-failed', detail: 'frozen' }],
    });
  });

  describe('when somebody else swept a part in the meantime', () => {
    const parts = [makeSweep(60n, USDC), makeSweep(40n, USDC)] as const;
    const rest = [makeSweep(60n, USDC), makeSweep(15n, USDC)] as const;
    const left = { holdings: [makeHolding(USDC, 75n)], unread: [] };

    beforeEach(() => {
      sweepsOf.mockImplementation((_holdings, _sender, { isContested = false } = {}) =>
        Promise.resolve(isContested ? rest : [...parts, usdt]),
      );
      simulate.mockImplementation((sweep) => (sweep === parts[1] ? CONFLICT : SUCCESS));
      readAgain.mockResolvedValue(left);
    });

    it.each([
      ['is out of date', CONFLICT],
      ['would move nothing', NOTHING],
    ])('reads that asset again and replaces all of its sweeps when one %s', async (_, answer) => {
      simulate.mockImplementation((sweep) => (sweep === parts[1] ? answer : SUCCESS));
      const plan = await planner.plan(MONEY);

      expect(readAgain).toHaveBeenCalledExactlyOnceWith([USDC]);
      expect(plan).toEqual({ steps: [usdt, ...rest].map(toStep), leftOut: [] });
    });

    it('reads an asset again only once when several of its sweeps are out of date', async () => {
      simulate.mockImplementation((sweep) =>
        sweep === parts[0] || sweep === parts[1] ? CONFLICT : SUCCESS,
      );
      const plan = await planner.plan(MONEY);

      expect(readAgain).toHaveBeenCalledExactlyOnceWith([USDC]);
      expect(plan.steps).toEqual([usdt, ...rest].map(toStep));
    });

    it('keeps a sweep that is out of date once more, for the sender to plan again', async () => {
      simulate.mockImplementation((sweep) => (touches(sweep, [USDC]) ? CONFLICT : SUCCESS));
      const plan = await planner.plan(MONEY);

      expect(readAgain).toHaveBeenCalledOnce();
      expect(plan).toEqual({ steps: [usdt, ...rest].map(toStep), leftOut: [] });
    });

    it('leaves out an asset that still would not move', async () => {
      simulate.mockImplementation((sweep) => (touches(sweep, [USDC]) ? NOTHING : SUCCESS));
      readAgain.mockResolvedValue({ holdings: [makeHolding(USDC, 75n)], unread: [] });
      sweepsOf.mockImplementation((_holdings, _sender, { isContested = false } = {}) =>
        Promise.resolve(isContested ? [usdc] : [usdc, usdt]),
      );

      expect(await planner.plan(MONEY)).toEqual({ steps: [toStep(usdt)], leftOut: [NO_RECORD] });
      expect(readAgain).toHaveBeenCalledOnce();
    });

    it('needs no sweep for an asset that is gone', async () => {
      readAgain.mockResolvedValue({ holdings: [], unread: [] });

      expect(await planner.plan(MONEY)).toEqual({ steps: [toStep(usdt)], leftOut: [] });
    });

    it('names an asset that it cannot read again beside one that it can', async () => {
      const unread = [{ asset: USDT, reason: 'balance-unreadable', detail: 'timeout' }] as const;
      simulate.mockImplementation((sweep) =>
        sweep === parts[1] || sweep === usdt ? CONFLICT : SUCCESS,
      );
      readAgain.mockResolvedValue({ ...left, unread });

      expect(await planner.plan(MONEY)).toEqual({ steps: rest.map(toStep), leftOut: unread });
      expect(readAgain).toHaveBeenCalledExactlyOnceWith([USDC, USDT]);
    });

    it('names an asset that it cannot read again', async () => {
      const unread = [{ asset: USDC, reason: 'balance-unreadable', detail: 'timeout' }] as const;
      readAgain.mockResolvedValue({ holdings: [], unread });

      expect((await planner.plan(MONEY)).leftOut).toEqual(unread);
    });
  });
});
