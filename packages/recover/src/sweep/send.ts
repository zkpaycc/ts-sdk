import type { SweepAssetSummary, UnsignedSweep } from '@zkpay/core';
import { deliver, describeFailure } from '../broadcast.js';
import { SweepConflictError, messageOf } from '../errors.js';
import type { Signer } from '../families/family.js';
import type { Io } from '../io.js';
import { isOneOf, type Plan, type Planner, type Step } from './plan.js';
import { combineResults, toResult, type OpenAsset, type SweepResult } from './result.js';

export interface SentSweep {
  readonly result: SweepResult;
  readonly txHashes: readonly string[];
  readonly problems: readonly string[];
}

interface Setback {
  /** A conflict means that somebody else forwarded a part of it first. */
  readonly kind: 'conflict' | 'failed';
  readonly reason: OpenAsset['reason'];
  readonly problem: string;
}

type Attempt = { readonly kind: 'landed'; readonly result: SweepResult } | Setback;

interface Progress {
  readonly swept: readonly SweepAssetSummary[];
  readonly open: readonly OpenAsset[];
  readonly problems: readonly string[];
}

interface Round extends Progress {
  readonly contested: readonly OpenAsset[];
  readonly hasFailed: boolean;
}

/** A plan for contested money starts with the largest coins, so after a few only dust can be left. */
export const MOST_ROUNDS = 4;

function couldNotPrepare(err: unknown): string {
  return `The next transaction could not be prepared: ${messageOf(err)}`;
}

/** What the dry run already refused keeps its own reason. */
function leaveOpen(steps: readonly Step[], reason: OpenAsset['reason']): readonly OpenAsset[] {
  return steps.flatMap(({ expected: { swept, open } }) => [
    ...open,
    ...swept.map(({ asset }) => ({ asset, reason })),
  ]);
}

function nameOnce(open: readonly OpenAsset[]): readonly OpenAsset[] {
  const names = open.map(({ asset }) => asset.caip19);
  return open.filter(({ asset }, index) => names.indexOf(asset.caip19) === index);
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
      kind: delivery.conflict === true ? 'conflict' : 'failed',
      reason: `transaction-${delivery.kind}`,
      problem: describeFailure(transaction.id, delivery),
    };
  } catch (err: unknown) {
    const kind = err instanceof SweepConflictError ? 'conflict' : 'failed';
    return { kind, reason: 'not-sent', problem: couldNotPrepare(err) };
  }
}

/** Goes on after a conflict, because no two transactions name the same coins. */
async function sendRound(
  steps: readonly Step[],
  send: (sweep: UnsignedSweep) => Promise<Attempt>,
): Promise<Round> {
  const swept: SweepAssetSummary[] = [];
  const open: OpenAsset[] = [];
  const contested: OpenAsset[] = [];
  const problems: string[] = [];
  for (const [index, step] of steps.entries()) {
    const attempt = await send(step.sweep);
    if (attempt.kind === 'landed') {
      swept.push(...attempt.result.swept);
      for (const asset of attempt.result.open) {
        (asset.reason === 'no-record' ? contested : open).push(asset);
      }
      continue;
    }
    problems.push(attempt.problem);
    if (attempt.kind === 'failed') {
      const unsent = steps.slice(index + 1);
      open.push(...leaveOpen([step], attempt.reason), ...leaveOpen(unsent, 'not-sent'));
      return { swept, open, contested, problems, hasFailed: true };
    }
    contested.push(...leaveOpen([step], attempt.reason));
  }
  return { swept, open, contested, problems, hasFailed: false };
}

/** Must not throw once something was sent, because an error means that nothing was. */
export async function sendSweeps(
  plan: Plan,
  signer: Signer,
  { stderr, clock }: Pick<Io, 'stderr' | 'clock'>,
  planAgain: Planner['planAgain'],
): Promise<SentSweep> {
  const txHashes: string[] = [];
  const send = (sweep: UnsignedSweep): Promise<Attempt> =>
    sendOne(sweep, signer, clock, (id) => {
      stderr(`Sending ${id}`);
      txHashes.push(id);
    });

  async function sendAll({ steps, leftOut }: Plan, roundsLeft: number): Promise<Progress> {
    const { swept, open, contested, problems, hasFailed } = await sendRound(steps, send);
    const assets = nameOnce(contested).map(({ asset }) => asset);
    const settled = [...leftOut, ...open].filter(({ asset }) => !isOneOf(asset, assets));
    const progress = { swept, open: [...settled, ...contested], problems };
    if (assets.length === 0 || hasFailed || roundsLeft === 1) return progress;

    let next: Plan;
    try {
      next = await planAgain(assets);
    } catch (err: unknown) {
      return { ...progress, problems: [...problems, couldNotPrepare(err)] };
    }
    const rest = await sendAll(next, roundsLeft - 1);
    return {
      swept: [...swept, ...rest.swept],
      open: [...settled, ...rest.open],
      problems: rest.problems,
    };
  }

  const { swept, open, problems } = await sendAll(plan, MOST_ROUNDS);
  return { result: combineResults([{ swept, open: nameOnce(open) }]), txHashes, problems };
}
