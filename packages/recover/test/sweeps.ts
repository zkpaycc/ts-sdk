import type { AssetRef, UnsignedSweep } from '@zkpay/core';
import type { Holding } from '../src/families/family.js';
import type { Step } from '../src/sweep/plan.js';

function makeAsset(name: string): AssetRef {
  return { caip19: `sui:testnet/coin:${name}`, raw: null, decimals: 6 };
}

export const USDC = makeAsset('usdc');
export const USDT = makeAsset('usdt');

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
  return { asset, balances: [{ asset, amount, form: 'coin-objects' }] };
}

export function toStep(sweep: UnsignedSweep): Step {
  return { sweep, expected: { swept: sweep.summary.assets, open: [] } };
}
