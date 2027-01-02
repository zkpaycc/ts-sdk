import type {
  AssetRef,
  SweepAssetSummary,
  SweepOutcome,
  SweepSimulation,
  UnconfirmedAsset,
  UnconfirmedReason,
  UnsignedSweep,
} from '@zkpay/core';

export type { SweepSimulation };

export type AssetRecord = Pick<SweepAssetSummary, 'merchant' | 'fee'> | UnconfirmedReason;

export function toSweepOutcome(
  { summary }: UnsignedSweep,
  recordOf: (asset: AssetRef) => AssetRecord,
): SweepOutcome {
  const swept: SweepAssetSummary[] = [];
  const unconfirmed: UnconfirmedAsset[] = [];
  for (const { asset } of summary.assets) {
    const record = recordOf(asset);
    if (typeof record === 'string') {
      unconfirmed.push({ asset, reason: record });
    } else {
      const { merchant, fee } = record;
      swept.push({ asset, amount: merchant + fee, merchant, fee });
    }
  }
  return { swept, unconfirmed };
}
