import type { AssetRef, UnsignedSweep } from '@zkpay/core';
import type { SweepSimulation } from '@zkpay/sdk/evm/sweep';
import type { Holding, Sweeper } from '../families/family.js';
import type { Money } from './money.js';
import { toResult, type OpenAsset, type SweepResult } from './result.js';

export interface Step {
  readonly sweep: UnsignedSweep;
  readonly expected: SweepResult;
}

export interface Plan {
  readonly steps: readonly Step[];
  readonly leftOut: readonly OpenAsset[];
}

export interface Planner {
  readonly plan: (money: Money) => Promise<Plan>;
  /** For assets that somebody else forwards too. Reads first what is left of them. */
  readonly planAgain: (assets: readonly AssetRef[]) => Promise<Plan>;
}

interface Trial {
  readonly sweep: UnsignedSweep;
  readonly simulation: SweepSimulation;
}

export function assetsOf({ summary }: UnsignedSweep): readonly AssetRef[] {
  return summary.assets.map(({ asset }) => asset);
}

export function isOneOf({ caip19 }: AssetRef, assets: readonly AssetRef[]): boolean {
  return assets.some((each) => each.caip19 === caip19);
}

export function touches(sweep: UnsignedSweep, assets: readonly AssetRef[]): boolean {
  return assetsOf(sweep).some((asset) => isOneOf(asset, assets));
}

function combinePlans(plans: readonly Plan[]): Plan {
  return {
    steps: plans.flatMap(({ steps }) => steps),
    leftOut: plans.flatMap(({ leftOut }) => leftOut),
  };
}

function isConflict(simulation: SweepSimulation): boolean {
  return !simulation.ok && simulation.conflict === true;
}

/** The contract records nothing for an asset that somebody else forwarded first. */
function isOutOfDate(simulation: SweepSimulation): boolean {
  if (!simulation.ok) return isConflict(simulation);
  return simulation.outcome?.unconfirmed.some(({ reason }) => reason === 'no-record') ?? false;
}

export function createPlanner(
  sweeper: Pick<Sweeper, 'plan' | 'simulate'>,
  sender: string,
  readAgain: (assets: readonly AssetRef[]) => Promise<Money>,
): Planner {
  async function plan({ holdings, unread }: Money): Promise<Plan> {
    const trials: Trial[] = [];
    const changed: AssetRef[] = [];
    for (const sweep of await sweeper.plan(holdings, sender)) {
      if (touches(sweep, changed)) continue;
      const simulation = await sweeper.simulate(sweep);
      if (isOutOfDate(simulation)) changed.push(...assetsOf(sweep));
      else trials.push({ sweep, simulation });
    }
    const current = trials.filter(({ sweep }) => !touches(sweep, changed));
    const plans = [await judgeAll(current, holdings), { steps: [], leftOut: unread }];
    if (changed.length > 0) plans.push(await planAgain(changed));
    return combinePlans(plans);
  }

  async function planAgain(assets: readonly AssetRef[]): Promise<Plan> {
    const { holdings, unread } = await readAgain(assets);
    if (holdings.length === 0) return { steps: [], leftOut: unread };
    const trials: Trial[] = [];
    for (const sweep of await sweeper.plan(holdings, sender, { isContested: true })) {
      trials.push({ sweep, simulation: await sweeper.simulate(sweep) });
    }
    return combinePlans([await judgeAll(trials, holdings), { steps: [], leftOut: unread }]);
  }

  async function judgeAll(trials: readonly Trial[], holdings: readonly Holding[]): Promise<Plan> {
    const plans: Plan[] = [];
    for (const trial of trials) plans.push(await judge(trial, holdings));
    return combinePlans(plans);
  }

  async function judge({ sweep, simulation }: Trial, holdings: readonly Holding[]): Promise<Plan> {
    const estimate = { swept: sweep.summary.assets, open: [] };
    if (simulation.ok) {
      const { outcome } = simulation;
      const expected = outcome === null ? estimate : toResult(outcome);
      return expected.swept.length === 0
        ? { steps: [], leftOut: expected.open }
        : { steps: [{ sweep, expected }], leftOut: [] };
    }
    // Whoever sends it finds out whether it still conflicts then, and plans again.
    if (isConflict(simulation)) return { steps: [{ sweep, expected: estimate }], leftOut: [] };

    const assets = assetsOf(sweep);
    if (assets.length > 1) return planOneByOne(holdings.filter(({ asset }) => isOneOf(asset, assets)));
    const detail = simulation.error;
    return {
      steps: [],
      leftOut: assets.map((asset) => ({ asset, reason: 'dry-run-failed', detail })),
    };
  }

  /** One bad asset fails the transaction that it shares with the others. */
  async function planOneByOne(holdings: readonly Holding[]): Promise<Plan> {
    const plans: Plan[] = [];
    for (const holding of holdings) plans.push(await plan({ holdings: [holding], unread: [] }));
    return combinePlans(plans);
  }

  return { plan, planAgain };
}
