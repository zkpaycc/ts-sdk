import type { UnsignedSweep } from '@zkpay/core';
import { deliver, describeFailure } from '../broadcast.js';
import { SweepConflictError, messageOf } from '../errors.js';
import type { Signer } from '../families/family.js';
import type { Io } from '../io.js';
import { MOST_CONFLICTS, assetsOf, touches, type Plan, type Planner, type Step } from './plan.js';
import { combineResults, toResult, type OpenAsset, type SweepResult } from './result.js';

export interface SentSweep {
  readonly result: SweepResult;
  readonly txHashes: readonly string[];
  readonly problem?: string;
}

type Attempt =
  | { readonly kind: 'landed'; readonly result: SweepResult }
  | {
      readonly kind: 'conflict' | 'stopped';
      readonly reason: OpenAsset['reason'];
      readonly problem: string;
    };

interface Waiting extends Step {
  readonly conflictsLeft: number;
}

function leaveOpen(steps: readonly Step[], reason: OpenAsset['reason']): SweepResult {
  const assets = steps.flatMap(({ expected }) => expected.swept.map(({ asset }) => asset));
  return { swept: [], open: [...new Set(assets)].map((asset) => ({ asset, reason })) };
}

function couldNotPrepare(err: unknown): string {
  return `The next transaction could not be prepared: ${messageOf(err)}`;
}

async function sendOne(
  sweep: UnsignedSweep,
  signer: Signer,
  clock: Io['clock'],
  onSending: (id: string) => void,
): Promise<Attempt> {
  try {
    const transaction = await signer.sign(sweep);
    onSending(transaction.id);
    const delivery = await deliver(transaction, clock);
    if (delivery.kind === 'landed') return { kind: 'landed', result: toResult(delivery.result) };
    return {
      kind: delivery.conflict === true ? 'conflict' : 'stopped',
      reason: `transaction-${delivery.kind}`,
      problem: describeFailure(transaction.id, delivery),
    };
  } catch (err: unknown) {
    return {
      kind: err instanceof SweepConflictError ? 'conflict' : 'stopped',
      reason: 'not-sent',
      problem: couldNotPrepare(err),
    };
  }
}

/** Must not throw once something was sent, because an error means that nothing was. */
export async function sendSweeps(
  steps: readonly Step[],
  signer: Signer,
  { stderr, clock }: Pick<Io, 'stderr' | 'clock'>,
  planAgain: Planner['planAgain'],
): Promise<SentSweep> {
  const results: SweepResult[] = [];
  const txHashes: string[] = [];
  let waiting: readonly Waiting[] = steps.map((step) => ({ ...step, conflictsLeft: MOST_CONFLICTS }));

  const stop = (reason: OpenAsset['reason'], problem: string): SentSweep => ({
    result: combineResults([
      ...results,
      leaveOpen(waiting.slice(0, 1), reason),
      leaveOpen(waiting.slice(1), 'not-sent'),
    ]),
    txHashes,
    problem,
  });

  for (let [next] = waiting; next !== undefined; [next] = waiting) {
    const { sweep, conflictsLeft } = next;
    const attempt = await sendOne(sweep, signer, clock, (id) => {
      stderr(`Sending ${id}`);
      txHashes.push(id);
    });
    if (attempt.kind === 'landed') {
      results.push(attempt.result);
      waiting = waiting.slice(1);
      continue;
    }
    if (attempt.kind === 'stopped' || conflictsLeft === 0) {
      return stop(attempt.reason, attempt.problem);
    }

    stderr('Somebody else forwarded a part of this payment. Checking what is left.');
    const assets = assetsOf(sweep);
    let rest: Plan;
    try {
      rest = await planAgain(assets);
    } catch (err: unknown) {
      return stop('not-sent', couldNotPrepare(err));
    }
    results.push({ swept: [], open: rest.leftOut });
    waiting = [
      ...rest.steps.map((step) => ({ ...step, conflictsLeft: conflictsLeft - 1 })),
      ...waiting.filter((step) => !touches(step.sweep, assets)),
    ];
  }
  return { result: combineResults(results), txHashes };
}
