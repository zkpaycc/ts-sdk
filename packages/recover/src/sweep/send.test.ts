import type { SweepOutcome, UnsignedSweep } from '@zkpay/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createJumpingClock } from '../../test/io.js';
import { USDC, USDT, makeSweep, toStep } from '../../test/sweeps.js';
import type { SignedTransaction, TransactionStatus } from '../broadcast.js';
import { SweepConflictError } from '../errors.js';
import { MOST_CONFLICTS, type Plan } from './plan.js';
import { sendSweeps } from './send.js';

const CONFLICT = { state: 'failed', reason: 'abort 3', conflict: true } as const;

function landed({ summary }: UnsignedSweep): TransactionStatus<SweepOutcome> {
  return { state: 'landed', result: { swept: summary.assets, unconfirmed: [] } };
}

describe('sendSweeps', () => {
  const first = makeSweep(60n, USDC);
  const second = makeSweep(40n, USDC);
  const other = makeSweep(100n, USDT);
  const rest = makeSweep(75n, USDC);
  const planAgain = vi.fn<() => Promise<Plan>>();
  const read = vi.fn<(sweep: UnsignedSweep) => TransactionStatus<SweepOutcome>>();

  const send = (...sweeps: readonly UnsignedSweep[]) => {
    let count = 0;
    const sign = (sweep: UnsignedSweep): Promise<SignedTransaction<SweepOutcome>> => {
      const status = read(sweep);
      count += 1;
      return Promise.resolve({
        id: `tx-${String(count)}`,
        waitMs: 1_000,
        send: () => Promise.resolve(),
        readStatus: () => Promise.resolve(status),
      });
    };
    const io = { stderr: () => undefined, clock: createJumpingClock() };
    return sendSweeps(sweeps.map(toStep), { address: '0xsender', sign }, io, planAgain);
  };

  beforeEach(() => {
    planAgain.mockReset().mockResolvedValue({ steps: [], leftOut: [] });
    read.mockReset().mockImplementation(landed);
  });

  it('adds up what the transactions of one asset moved', async () => {
    const { result, txHashes, problem } = await send(first, second);

    expect(result.swept).toMatchObject([{ asset: USDC, amount: 100n }]);
    expect(txHashes).toEqual(['tx-1', 'tx-2']);
    expect(problem).toBeUndefined();
  });

  it('stops at a transaction that failed, and names everything that stays', async () => {
    read.mockReturnValueOnce({ state: 'failed', reason: 'out of gas' });
    const { result, problem } = await send(first, other);

    expect(result).toEqual({
      swept: [],
      open: [
        { asset: USDC, reason: 'transaction-failed' },
        { asset: USDT, reason: 'not-sent' },
      ],
    });
    expect(problem).toContain('out of gas');
    expect(planAgain).not.toHaveBeenCalled();
  });

  describe('when somebody else swept a part in the meantime', () => {
    it.each([
      ['before it is sent', () => {
        read.mockImplementationOnce(() => {
          throw new SweepConflictError('abort 3');
        });
      }],
      ['on the chain', () => {
        read.mockReturnValueOnce(CONFLICT);
      }],
    ])('sends a new plan for that asset, noticed %s', async (_, arrange) => {
      arrange();
      planAgain.mockResolvedValue({ steps: [toStep(rest)], leftOut: [] });
      const { result, problem } = await send(first, second, other);

      expect(planAgain).toHaveBeenCalledExactlyOnceWith([USDC]);
      expect(result.open).toEqual([]);
      expect(result.swept).toMatchObject([
        { asset: USDC, amount: 75n },
        { asset: USDT, amount: 100n },
      ]);
      expect(problem).toBeUndefined();
    });

    it('names what the new plan leaves out', async () => {
      const open = { asset: USDC, reason: 'dry-run-failed', detail: 'frozen' } as const;
      read.mockReturnValueOnce(CONFLICT);
      planAgain.mockResolvedValue({ steps: [], leftOut: [open] });

      expect((await send(first)).result).toEqual({ swept: [], open: [open] });
    });

    it('reports what it sent when it cannot read what is left', async () => {
      read.mockReturnValueOnce(landed(other)).mockReturnValueOnce(CONFLICT);
      planAgain.mockRejectedValue(new Error('timeout'));
      const { result, txHashes, problem } = await send(other, first);

      expect(txHashes).toEqual(['tx-1', 'tx-2']);
      expect(result.swept).toMatchObject([{ asset: USDT }]);
      expect(result.open).toEqual([{ asset: USDC, reason: 'not-sent' }]);
      expect(problem).toContain('timeout');
    });

    it('gives up after a few conflicts and names the asset', async () => {
      read.mockReturnValue(CONFLICT);
      planAgain.mockResolvedValue({ steps: [toStep(rest)], leftOut: [] });
      const { result } = await send(first);

      expect(planAgain).toHaveBeenCalledTimes(MOST_CONFLICTS);
      expect(result.open).toEqual([{ asset: USDC, reason: 'transaction-failed' }]);
    });
  });
});
