import type { AssetRef, SweepOutcome, UnsignedSweep } from '@zkpay/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createJumpingClock } from '../../test/io.js';
import { USDC, USDT, makeSweep, toStep } from '../../test/sweeps.js';
import type { SignedTransaction, TransactionStatus } from '../broadcast.js';
import { SweepConflictError } from '../errors.js';
import { isOneOf, type Plan } from './plan.js';
import type { OpenAsset } from './result.js';
import { MOST_ROUNDS, sendSweeps } from './send.js';

const CONFLICT = { state: 'failed', reason: 'abort 3', conflict: true } as const;
const FROZEN = { asset: USDC, reason: 'dry-run-failed', detail: 'frozen' } as const;
const DEFERRED = { asset: USDT, reason: 'payout-deferred' } as const;

function landed({ summary }: UnsignedSweep): TransactionStatus<SweepOutcome> {
  return { state: 'landed', result: { swept: summary.assets, unconfirmed: [] } };
}

/** Somebody else forwarded these assets first. */
function landedWithout(...gone: readonly AssetRef[]) {
  return ({ summary: { assets } }: UnsignedSweep): TransactionStatus<SweepOutcome> => {
    const unconfirmed = gone.map((asset) => ({ asset, reason: 'no-record' as const }));
    const swept = assets.filter(({ asset }) => !isOneOf(asset, gone));
    return { state: 'landed', result: { swept, unconfirmed } };
  };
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
  const sentSweeps = () => statusOf.mock.calls.map(([sweep]) => sweep);

  let log: string[];

  const sendPlan = (plan: Plan) => {
    let count = 0;
    const sign = (sweep: UnsignedSweep): Promise<SignedTransaction<SweepOutcome>> => {
      const status = statusOf(sweep);
      count += 1;
      const id = `tx-${String(count)}`;
      return Promise.resolve({
        id,
        waitMs: 1_000,
        send: () => {
          log.push(`${id} went out`);
          return Promise.resolve();
        },
        readStatus: () => Promise.resolve(status),
      });
    };
    const io = {
      stderr: (line: string) => {
        log.push(line);
      },
      clock: createJumpingClock(),
    };
    return sendSweeps(plan, { address: '0xsender', sign }, io, planAgain);
  };
  const send = (...sweeps: readonly UnsignedSweep[]) => sendPlan(planOf(...sweeps));

  beforeEach(() => {
    log = [];
    planAgain.mockReset().mockResolvedValue(planOf());
    statusOf.mockReset().mockImplementation(landed);
  });

  it('adds up what the transactions of one asset moved', async () => {
    const { result, txHashes, problems } = await send(first, second);

    expect(result.swept).toMatchObject([{ asset: USDC, amount: 100n }]);
    expect(txHashes).toEqual(['tx-1', 'tx-2']);
    expect(problems).toEqual([]);
  });

  it('names each transaction before it goes out, in case the tool is stopped in between', async () => {
    await send(first, other);

    expect(log).toEqual(['Sending tx-1', 'tx-1 went out', 'Sending tx-2', 'tx-2 went out']);
  });

  it('names what the plan left out', async () => {
    const { result } = await sendPlan({ steps: [toStep(other)], leftOut: [FROZEN] });

    expect(result).toMatchObject({ swept: [{ asset: USDT }], open: [FROZEN] });
  });

  describe('when a transaction fails', () => {
    beforeEach(() => {
      statusOf.mockReturnValueOnce({ state: 'failed', reason: 'out of gas' });
    });

    it('stops, and names everything that stays', async () => {
      const { result, problems } = await send(first, other);

      expect(result).toEqual({
        swept: [],
        open: [
          { asset: USDC, reason: 'transaction-failed' },
          { asset: USDT, reason: 'not-sent' },
        ],
      });
      expect(problems).toEqual([expect.stringContaining('out of gas')]);
      expect(sentSweeps()).toEqual([first]);
      expect(planAgain).not.toHaveBeenCalled();
    });

    it('names an asset once that several transactions would have moved', async () => {
      const { result } = await send(first, second);

      expect(result.open).toEqual([{ asset: USDC, reason: 'transaction-failed' }]);
    });

    it('keeps the reason of an asset that the dry run already refused', async () => {
      const step = { sweep: first, expected: { ...toStep(first).expected, open: [DEFERRED] } };
      const { result } = await sendPlan({ steps: [step], leftOut: [] });

      expect(result.open).toEqual([DEFERRED, { asset: USDC, reason: 'transaction-failed' }]);
    });
  });

  describe('when somebody else swept a part in the meantime', () => {
    const isStale = (sweep: UnsignedSweep) => (sweep === first ? CONFLICT : landed(sweep));

    it.each<[string, (sweep: UnsignedSweep) => TransactionStatus<SweepOutcome>]>([
      ['before it is sent', () => {
        throw new SweepConflictError('abort 3');
      }],
      ['on the chain', () => CONFLICT],
      ['by a transaction that moved nothing', landedWithout(USDC)],
    ])('sends a new plan for that asset, noticed %s', async (_, answer) => {
      statusOf.mockImplementationOnce(answer);
      planAgain.mockResolvedValue(planOf(rest));
      const { result, problems } = await send(first, other);

      expect(planAgain).toHaveBeenCalledExactlyOnceWith([USDC]);
      expect(result.open).toEqual([]);
      expect(result.swept).toMatchObject([
        { asset: USDT, amount: 100n },
        { asset: USDC, amount: 75n },
      ]);
      expect(problems).toEqual([]);
    });

    it('keeps what the same transaction moved of another asset', async () => {
      statusOf.mockImplementationOnce(landedWithout(USDC));
      planAgain.mockResolvedValue(planOf(rest));

      const { result } = await send(makeSweep(100n, USDT, USDC));

      expect(planAgain).toHaveBeenCalledExactlyOnceWith([USDC]);
      expect(result).toMatchObject({
        swept: [
          { asset: USDT, amount: 100n },
          { asset: USDC, amount: 75n },
        ],
        open: [],
      });
    });

    it('first sends everything else that it planned', async () => {
      statusOf.mockImplementation(isStale);
      planAgain.mockResolvedValue(planOf(rest));
      await send(first, second, other);

      expect(sentSweeps()).toEqual([first, second, other, rest]);
    });

    it('asks once for all that is out of date', async () => {
      statusOf.mockReturnValueOnce(CONFLICT).mockReturnValueOnce(CONFLICT).mockReturnValueOnce(CONFLICT);
      await send(first, second, other);

      expect(planAgain).toHaveBeenCalledExactlyOnceWith([USDC, USDT]);
    });

    it('names what the new plan leaves out, and forgets what the old one did', async () => {
      const old: OpenAsset = { asset: USDC, reason: 'dry-run-failed', detail: 'old' };
      statusOf.mockReturnValueOnce(CONFLICT);
      planAgain.mockResolvedValue({ steps: [], leftOut: [FROZEN] });

      const { result } = await sendPlan({ steps: [toStep(first)], leftOut: [old] });

      expect(result).toEqual({ swept: [], open: [FROZEN] });
    });

    it('still names another asset that the first plan left out, when the new plan lands', async () => {
      const frozen = { ...FROZEN, asset: USDT };
      statusOf.mockReturnValueOnce(CONFLICT);
      planAgain.mockResolvedValue(planOf(rest));

      const { result } = await sendPlan({ steps: [toStep(first)], leftOut: [frozen] });

      expect(result).toMatchObject({ swept: [{ asset: USDC, amount: 75n }], open: [frozen] });
    });

    it('says so when it cannot read what is left', async () => {
      statusOf.mockReturnValueOnce(CONFLICT);
      planAgain.mockRejectedValue(new Error('timeout'));
      const { result, problems } = await send(first, other);

      expect(result).toMatchObject({
        swept: [{ asset: USDT }],
        open: [{ asset: USDC, reason: 'transaction-failed' }],
      });
      expect(problems.join('\n')).toMatch(/abort 3[^]*timeout/);
    });

    it('does not plan again once another transaction failed', async () => {
      statusOf
        .mockReturnValueOnce(CONFLICT)
        .mockReturnValueOnce({ state: 'failed', reason: 'out of gas' });
      const { result } = await send(first, other);

      expect(planAgain).not.toHaveBeenCalled();
      expect(result.open).toEqual([
        { asset: USDT, reason: 'transaction-failed' },
        { asset: USDC, reason: 'transaction-failed' },
      ]);
    });

    it('ends although a part of every new plan moves money and another is out of date', async () => {
      statusOf.mockImplementation(isStale);
      planAgain.mockResolvedValue(planOf(rest, first));
      const { result, problems } = await send(first);

      expect(planAgain).toHaveBeenCalledTimes(MOST_ROUNDS - 1);
      expect(result).toMatchObject({
        swept: [{ asset: USDC, amount: BigInt(MOST_ROUNDS - 1) * 75n }],
        open: [{ asset: USDC, reason: 'transaction-failed' }],
      });
      expect(problems).toEqual([expect.stringContaining('abort 3')]);
    });
  });
});
