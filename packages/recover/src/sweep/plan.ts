import type { UnsignedSweep } from '@zkpay/core';
import type { Holding, Sweeper } from '../families/family.js';
import { toResult, type OpenAsset, type SweepResult } from './result.js';

/** A transaction that moves money, as far as a dry run can tell. */
export interface Step {
  readonly sweep: UnsignedSweep;
  readonly expected: SweepResult;
}

export interface Plan {
  readonly steps: readonly Step[];
  /** What the dry runs ruled out. */
  readonly leftOut: readonly OpenAsset[];
}

/** Without a chain that shows what would move, only the balances tell. */
function expectAll({ summary }: UnsignedSweep): SweepResult {
  return { swept: summary.assets, open: [] };
}

async function dryRun(sweep: UnsignedSweep, { simulate }: Sweeper): Promise<Step | readonly OpenAsset[]> {
  const simulation = await simulate(sweep);
  if (!simulation.ok) {
    const detail = simulation.error;
    return sweep.summary.assets.map(({ asset }) => ({ asset, reason: 'dry-run-failed', detail }));
  }
  const { outcome } = simulation;
  const expected = outcome === null ? expectAll(sweep) : toResult(outcome);
  return expected.swept.length === 0 ? expected.open : { sweep, expected };
}

/**
 * Tries every transaction before anybody signs one. When one with several assets fails, each asset
 * gets its own, so that a broken token does not stop the others.
 */
export async function planSweep(
  sweeper: Sweeper,
  holdings: readonly Holding[],
  sender: string,
): Promise<Plan> {
  const steps: Step[] = [];
  const leftOut: OpenAsset[] = [];
  for (const sweep of await sweeper.plan(holdings, sender)) {
    const tried = await dryRun(sweep, sweeper);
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
