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
  /** Reads first what is left of the assets, because somebody else swept a part of them. */
  readonly planAgain: (assets: readonly AssetRef[]) => Promise<Plan>;
}

interface Trial {
  readonly sweep: UnsignedSweep;
  readonly simulation: SweepSimulation;
}

/** Each conflict moved money to the merchant, so more in a row than this are an attack or a bug. */
export const MOST_CONFLICTS = 3;

export function assetsOf({ summary }: UnsignedSweep): readonly AssetRef[] {
  return summary.assets.map(({ asset }) => asset);
}

export function touches(sweep: UnsignedSweep, assets: readonly AssetRef[]): boolean {
  return assetsOf(sweep).some(({ caip19 }) => assets.some((each) => each.caip19 === caip19));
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

export function createPlanner(
  sweeper: Pick<Sweeper, 'plan' | 'simulate'>,
  sender: string,
  readMoney: (assets: readonly AssetRef[]) => Promise<Money>,
): Planner {
  async function plan(holdings: readonly Holding[], conflictsLeft: number): Promise<Plan> {
    const trials: Trial[] = [];
    const changed: AssetRef[] = [];
    for (const sweep of await sweeper.plan(holdings, sender)) {
      if (touches(sweep, changed)) continue;
      const simulation = await sweeper.simulate(sweep);
      if (conflictsLeft > 0 && isConflict(simulation)) changed.push(...assetsOf(sweep));
      else trials.push({ sweep, simulation });
    }
    const plans: Plan[] = [];
    for (const trial of trials) {
      if (!touches(trial.sweep, changed)) plans.push(await judge(trial, holdings, conflictsLeft));
    }
    if (changed.length > 0) plans.push(await planAgain(changed, conflictsLeft - 1));
    return combinePlans(plans);
  }

  async function judge(
    { sweep, simulation }: Trial,
    holdings: readonly Holding[],
    conflictsLeft: number,
  ): Promise<Plan> {
    if (simulation.ok) {
      const { outcome } = simulation;
      const expected = outcome === null ? { swept: sweep.summary.assets, open: [] } : toResult(outcome);
      return expected.swept.length === 0
        ? { steps: [], leftOut: expected.open }
        : { steps: [{ sweep, expected }], leftOut: [] };
    }
    const assets = assetsOf(sweep);
    if (assets.length === 1) {
      const detail = simulation.error;
      return {
        steps: [],
        leftOut: assets.map((asset) => ({ asset, reason: 'dry-run-failed', detail })),
      };
    }
    return await planOneByOne(
      holdings.filter(({ asset }) => touches(sweep, [asset])),
      conflictsLeft,
    );
  }

  /** One bad asset fails the transaction that it shares with the others. */
  async function planOneByOne(holdings: readonly Holding[], conflictsLeft: number): Promise<Plan> {
    const plans: Plan[] = [];
    for (const holding of holdings) plans.push(await plan([holding], conflictsLeft));
    return combinePlans(plans);
  }

  async function planMoney({ holdings, unread }: Money, conflictsLeft: number): Promise<Plan> {
    if (holdings.length === 0) return { steps: [], leftOut: unread };
    const { steps, leftOut } = await plan(holdings, conflictsLeft);
    return { steps, leftOut: [...leftOut, ...unread] };
  }

  async function planAgain(assets: readonly AssetRef[], conflictsLeft: number): Promise<Plan> {
    return await planMoney(await readMoney(assets), conflictsLeft);
  }

  return {
    plan: (money) => planMoney(money, MOST_CONFLICTS),
    planAgain: (assets) => planAgain(assets, MOST_CONFLICTS),
  };
}
