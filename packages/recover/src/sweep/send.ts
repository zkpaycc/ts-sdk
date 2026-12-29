import { deliver, describeFailure } from '../broadcast.js';
import { messageOf } from '../errors.js';
import type { Signer } from '../families/family.js';
import type { Io } from '../io.js';
import type { Step } from './plan.js';
import { combineResults, toResult, type OpenAsset, type SweepResult } from './result.js';

export interface SentSweep {
  readonly result: SweepResult;
  readonly txHashes: readonly string[];
  readonly problem?: string;
}

function leaveOpen(steps: readonly Step[], reason: OpenAsset['reason']): SweepResult {
  const assets = steps.flatMap(({ expected }) => expected.swept.map(({ asset }) => asset));
  return { swept: [], open: [...new Set(assets)].map((asset) => ({ asset, reason })) };
}

/** Must not throw once something was sent, because an error means that nothing was. */
export async function sendSweeps(
  steps: readonly Step[],
  signer: Signer,
  { stderr, clock }: Pick<Io, 'stderr' | 'clock'>,
): Promise<SentSweep> {
  const results: SweepResult[] = [];
  const txHashes: string[] = [];
  const stop = (index: number, reason: OpenAsset['reason'], problem: string): SentSweep => ({
    result: combineResults([
      ...results,
      leaveOpen(steps.slice(index, index + 1), reason),
      leaveOpen(steps.slice(index + 1), 'not-sent'),
    ]),
    txHashes,
    problem,
  });

  for (const [index, { sweep }] of steps.entries()) {
    try {
      const transaction = await signer.sign(sweep);
      stderr(`Sending ${transaction.id}`);
      txHashes.push(transaction.id);
      const delivery = await deliver(transaction, clock);
      if (delivery.kind !== 'landed') {
        return stop(index, `transaction-${delivery.kind}`, describeFailure(transaction.id, delivery));
      }
      results.push(toResult(delivery.result));
    } catch (err: unknown) {
      return stop(index, 'not-sent', `The next transaction could not be prepared: ${messageOf(err)}`);
    }
  }
  return { result: combineResults(results), txHashes };
}
