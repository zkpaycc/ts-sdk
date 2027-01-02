import type { AssetRef, UnsignedSweep } from '@zkpay/core';
import { coinAsset } from '../../chains/test/sui/payment.js';
import type { Holding } from '../src/families/family.js';
import type { Step } from '../src/sweep/plan.js';

export const USDC = coinAsset('usdc');
export const USDT = coinAsset('usdt');

export function makeSweep(amount: bigint, ...assets: readonly AssetRef[]): UnsignedSweep {
  return {
    family: 'sui',
    payload: {},
    summary: {
      deposit: '0x1',
      destination: '0x2',
      assets: assets.map((asset) => ({ asset, amount, merchant: amount - 5n, fee: 5n })),
    },
  };
}

export function makeHolding(asset: AssetRef, amount: bigint): Holding {
  return { asset, balances: [{ asset, amount, parts: { coinObjects: amount, addressBalance: 0n } }] };
}

export function toStep(sweep: UnsignedSweep): Step {
  return { sweep, expected: { swept: sweep.summary.assets, open: [] } };
}
