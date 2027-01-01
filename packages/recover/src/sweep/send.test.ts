import type { SweepOutcome, UnsignedSweep } from '@zkpay/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createJumpingClock } from '../../test/io.js';
import { USDC, USDT, makeSweep, toStep } from '../../test/sweeps.js';
import type { SignedTransaction, TransactionStatus } from '../broadcast.js';
import { SweepConflictError } from '../errors.js';
import type { Plan } from './plan.js';
import type { OpenAsset } from './result.js';
import { MOST_CONFLICTS, sendSweeps } from './send.js';

const CONFLICT = { state: 'failed', reason: 'abort 3', conflict: true } as const;
const FROZEN = { asset: USDC, reason: 'dry-run-failed', detail: 'frozen' } as const;

function landed({ summary }: UnsignedSweep): TransactionStatus<SweepOutcome> {
  return { state: 'landed', result: { swept: summary.assets, unconfirmed: [] } };
}

function landedWithoutRecord({ summary }: UnsignedSweep): TransactionStatus<SweepOutcome> {
  const unconfirmed = summary.assets.map(({ asset }) => ({ asset, reason: 'no-record' as const }));
  return { state: 'landed', result: { swept: [], unconfirmed } };
}

function planOf(...sweeps: readonly UnsignedSweep[]): Plan {
  return { steps: sweeps.map(toStep), leftOut: [] };
}

describe('sendSweeps', () => {
  const first = makeSweep(60n, USDC);
  const second = makeSweep(40n, USDC);
  const other = makeSweep(100n, USDT);
  const rest = makeSweep(75n, USDC);
  const planAgain = vi.fn<() => Promise<Plan>>();
  const statusOf = vi.fn<(sweep: UnsignedSweep) => TransactionStatus<SweepOutcome>>();

  const sendPlan = (plan: Plan) => {
    let count = 0;
    const sign = (sweep: UnsignedSweep): Promise<SignedTransaction<SweepOutcome>> => {
      const status = statusOf(sweep);
      count += 1;
      return Promise.resolve({
        id: `tx-${String(count)}`,
        waitMs: 1_000,
        send: () => Promise.resolve(),
        readStatus: () => Promise.resolve(status),
      });
    };
    const io = { stderr: () => undefined, clock: createJumpingClock() };
    return sendSweeps(plan, { address: '0xsender', sign }, io, planAgain);
  };
  const send = (...sweeps: readonly UnsignedSweep[]) => sendPlan(planOf(...sweeps));

  beforeEach(() => {
    planAgain.mockReset().mockResolvedValue(planOf());
    statusOf.mockReset().mockImplementation(landed);
  });

  it('adds up what the transactions of one asset moved', async () => {
    const { result, txHashes, problems } = await send(first, second);

    expect(result.swept).toMatchObject([{ asset: USDC, amount: 100n }]);
    expect(txHashes).toEqual(['tx-1', 'tx-2']);
    expect(problems).toEqual([]);
  });

  it('names what the plan left out', async () => {
    const { result } = await sendPlan({ steps: [toStep(other)], leftOut: [FROZEN] });

    expect(result).toMatchObject({ swept: [{ asset: USDT }], open: [FROZEN] });
  });

  it('stops at a transaction that failed, and names everything that stays', async () => {
    statusOf.mockReturnValueOnce({ state: 'failed', reason: 'out of gas' });
    const { result, problems } = await send(first, other);

    expect(result).toEqual({
      swept: [],
      open: [
        { asset: USDC, reason: 'transaction-failed' },
        { asset: USDT, reason: 'not-sent' },
      ],
    });
    expect(problems).toEqual([expect.stringContaining('out of gas')]);
    expect(planAgain).not.toHaveBeenCalled();
  });

  describe('when somebody else swept a part in the meantime', () => {
    it.each<[string, (sweep: UnsignedSweep) => TransactionStatus<SweepOutcome>]>([
      ['before it is sent', () => {
        throw new SweepConflictError('abort 3');
      }],
      ['on the chain', () => CONFLICT],
      ['by a transaction that moved nothing', landedWithoutRecord],
    ])('sends a new plan for that asset, noticed %s', async (_, answer) => {
      statusOf.mockImplementationOnce(answer);
      planAgain.mockResolvedValue(planOf(rest));
      const { result, problems } = await send(first, second, other);

      expect(planAgain).toHaveBeenCalledExactlyOnceWith([USDC]);
      expect(result.open).toEqual([]);
      expect(result.swept).toMatchObject([
        { asset: USDC, amount: 75n },
        { asset: USDT, amount: 100n },
      ]);
      expect(problems).toEqual([]);
    });

    it('names what the new plan leaves out, and forgets what the old one did', async () => {
      const old: OpenAsset = { asset: USDC, reason: 'dry-run-failed', detail: 'old' };
      statusOf.mockReturnValueOnce(CONFLICT);
      planAgain.mockResolvedValue({ steps: [], leftOut: [FROZEN] });

      const { result } = await sendPlan({ steps: [toStep(first)], leftOut: [old] });

      expect(result).toEqual({ swept: [], open: [FROZEN] });
    });

    it('goes on with the other assets when it cannot read what is left', async () => {
      statusOf.mockReturnValueOnce(CONFLICT);
      planAgain.mockRejectedValue(new Error('timeout'));
      const { result, problems } = await send(first, other);

      expect(result).toMatchObject({
        swept: [{ asset: USDT }],
        open: [{ asset: USDC, reason: 'transaction-failed' }],
      });
      expect(problems.join('\n')).toMatch(/abort 3[^]*timeout/);
    });

    it('goes on with the other assets after a few conflicts in a row', async () => {
      statusOf.mockImplementation((sweep) => (sweep === other ? landed(sweep) : CONFLICT));
      planAgain.mockResolvedValue(planOf(rest));
      const { result, problems } = await send(first, other);

      expect(planAgain).toHaveBeenCalledTimes(MOST_CONFLICTS);
      expect(result).toMatchObject({
        swept: [{ asset: USDT }],
        open: [{ asset: USDC, reason: 'transaction-failed' }],
      });
      expect(problems).toEqual([expect.stringContaining('abort 3')]);
    });

    it('counts the conflicts anew after each transaction that moved money', async () => {
      let left = MOST_CONFLICTS + 2;
      statusOf.mockImplementation((sweep) => (sweep === first ? CONFLICT : landed(sweep)));
      planAgain.mockImplementation(() => {
        left -= 1;
        return Promise.resolve(left > 0 ? planOf(rest, first) : planOf(rest));
      });
      const { result } = await send(first);

      expect(result.open).toEqual([]);
      expect(result.swept).toMatchObject([{ amount: BigInt(MOST_CONFLICTS + 2) * 75n }]);
    });
  });
});
