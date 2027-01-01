import type { AssetRef, UnsignedSweep } from '@zkpay/core';
import { deliver, describeFailure } from '../broadcast.js';
import { SweepConflictError, messageOf } from '../errors.js';
import type { Signer } from '../families/family.js';
import type { Io } from '../io.js';
import { assetsOf, isOneOf, touches, type Plan, type Planner, type Step } from './plan.js';
import { combineResults, toResult, type OpenAsset, type SweepResult } from './result.js';

export interface SentSweep {
  readonly result: SweepResult;
  readonly txHashes: readonly string[];
  readonly problems: readonly string[];
}

type Attempt =
  | { readonly kind: 'done'; readonly result: SweepResult; readonly conflict?: Conflict }
  | { readonly kind: 'stopped'; readonly reason: OpenAsset['reason']; readonly problem: string };

/** Somebody else forwarded a part of these assets first. */
interface Conflict {
  readonly assets: readonly AssetRef[];
  readonly reason: OpenAsset['reason'];
  readonly problem?: string;
}

/** In a row, for one asset. The largest coin goes alone after the first, so more are an attack or a bug. */
export const MOST_CONFLICTS = 3;
const NOTHING: SweepResult = { swept: [], open: [] };

function leaveOpen(steps: readonly Step[], reason: OpenAsset['reason']): readonly OpenAsset[] {
  const assets = steps.flatMap(({ expected }) => expected.swept.map(({ asset }) => asset));
  return [...new Set(assets)].map((asset) => ({ asset, reason }));
}

function couldNotPrepare(err: unknown): string {
  return `The next transaction could not be prepared: ${messageOf(err)}`;
}

/** The contract records nothing when there is nothing left to forward. */
function toAttempt({ swept, open }: SweepResult): Attempt {
  const isRecorded = ({ reason }: OpenAsset): boolean => reason !== 'no-record';
  const assets = open.filter((each) => !isRecorded(each)).map(({ asset }) => asset);
  return {
    kind: 'done',
    result: { swept, open: open.filter(isRecorded) },
    ...(assets.length === 0 ? {} : { conflict: { assets, reason: 'no-record' } }),
  };
}

async function sendOne(
  sweep: UnsignedSweep,
  signer: Signer,
  clock: Io['clock'],
  onSending: (id: string) => void,
): Promise<Attempt> {
  const toFailure = (isConflict: boolean, reason: OpenAsset['reason'], problem: string): Attempt =>
    isConflict
      ? { kind: 'done', result: NOTHING, conflict: { assets: assetsOf(sweep), reason, problem } }
      : { kind: 'stopped', reason, problem };
  try {
    const transaction = await signer.sign(sweep);
    onSending(transaction.id);
    const delivery = await deliver(transaction, clock);
    if (delivery.kind === 'landed') return toAttempt(toResult(delivery.result));
    const problem = describeFailure(transaction.id, delivery);
    return toFailure(delivery.conflict === true, `transaction-${delivery.kind}`, problem);
  } catch (err: unknown) {
    return toFailure(err instanceof SweepConflictError, 'not-sent', couldNotPrepare(err));
  }
}

/** Must not throw once something was sent, because an error means that nothing was. */
export async function sendSweeps(
  { steps, leftOut }: Plan,
  signer: Signer,
  { stderr, clock }: Pick<Io, 'stderr' | 'clock'>,
  planAgain: Planner['planAgain'],
): Promise<SentSweep> {
  const results: SweepResult[] = [];
  const txHashes: string[] = [];
  const problems: string[] = [];
  let waiting = steps;
  let open = leftOut;
  let conflictsInARow = 0;

  async function planRest({ assets, reason, problem }: Conflict): Promise<Plan> {
    const giveUp = (...why: readonly string[]): Plan => {
      problems.push(...(problem === undefined ? [] : [problem]), ...why);
      return { steps: [], leftOut: assets.map((asset) => ({ asset, reason })) };
    };
    if (conflictsInARow > MOST_CONFLICTS) return giveUp();
    try {
      return await planAgain(assets);
    } catch (err: unknown) {
      return giveUp(couldNotPrepare(err));
    }
  }

  for (let [next, ...others] = waiting; next !== undefined; [next, ...others] = waiting) {
    const attempt = await sendOne(next.sweep, signer, clock, (id) => {
      stderr(`Sending ${id}`);
      txHashes.push(id);
    });
    if (attempt.kind === 'stopped') {
      problems.push(attempt.problem);
      open = [...open, ...leaveOpen([next], attempt.reason), ...leaveOpen(others, 'not-sent')];
      break;
    }

    results.push(attempt.result);
    const { conflict } = attempt;
    if (conflict === undefined) {
      conflictsInARow = 0;
      waiting = others;
      continue;
    }
    conflictsInARow += 1;
    const rest = await planRest(conflict);
    if (rest.steps.length === 0) conflictsInARow = 0;
    open = [...open.filter(({ asset }) => !isOneOf(asset, conflict.assets)), ...rest.leftOut];
    waiting = [...rest.steps, ...others.filter(({ sweep }) => !touches(sweep, conflict.assets))];
  }
  return { result: combineResults([...results, { swept: [], open }]), txHashes, problems };
}
