import type { UnsignedSweep } from '@zkpay/core';
import type { Holding, Sweeper } from '../families/family.js';
import { toResult, type OpenAsset, type SweepResult } from './result.js';

export interface Step {
  readonly sweep: UnsignedSweep;
  readonly expected: SweepResult;
}

export interface Plan {
  readonly steps: readonly Step[];
  readonly leftOut: readonly OpenAsset[];
}

function expectAll({ summary }: UnsignedSweep): SweepResult {
  return { swept: summary.assets, open: [] };
}

const MAX_CONFLICT_RETRIES = 3;

async function dryRun(
  initial: UnsignedSweep,
  sweeper: Sweeper,
  sender: string,
): Promise<Step | readonly OpenAsset[]> {
  let current = initial;
  for (let retries = 0; ; retries += 1) {
    const simulation = await sweeper.simulate(current);
    if (!simulation.ok) {
      if (
        simulation.conflict &&
        sweeper.retryAfterConflict !== undefined &&
        retries < MAX_CONFLICT_RETRIES
      ) {
        const next = await sweeper.retryAfterConflict(current, sender);
        if (next === null) return [];
        current = next;
        continue;
      }
      const detail = simulation.error;
      return current.summary.assets.map(({ asset }) => ({ asset, reason: 'dry-run-failed', detail }));
    }
    const { outcome } = simulation;
    const expected = outcome === null ? expectAll(current) : toResult(outcome);
    return expected.swept.length === 0 ? expected.open : { sweep: current, expected };
  }
}

export async function planSweep(
  sweeper: Sweeper,
  holdings: readonly Holding[],
  sender: string,
): Promise<Plan> {
  const steps: Step[] = [];
  const leftOut: OpenAsset[] = [];
  for (const sweep of await sweeper.plan(holdings, sender)) {
    const tried = await dryRun(sweep, sweeper, sender);
    if ('sweep' in tried) {
      steps.push(tried);
    } else if (tried.length > 1 && tried.every(({ reason }) => reason === 'dry-run-failed')) {
      for (const holding of holdings.filter(({ asset }) => tried.some((each) => each.asset === asset))) {
        const alone = await planSweep(sweeper, [holding], sender);
        steps.push(...alone.steps);
        leftOut.push(...alone.leftOut);
      }
    } else {
      leftOut.push(...tried);
    }
  }
  return { steps, leftOut };
}
