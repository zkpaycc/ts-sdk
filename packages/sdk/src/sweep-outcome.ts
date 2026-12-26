import type {
  AssetRef,
  SweepAssetSummary,
  SweepOutcome,
  UnconfirmedAsset,
  UnconfirmedReason,
  UnsignedSweep,
} from '@zkpay/core';

export type SweepSimulation =
  | {
      readonly ok: true;
      /** `null` when the network accepts the sweep but does not show what it would move. */
      readonly outcome: SweepOutcome | null;
    }
  | { readonly ok: false; readonly error: string };

/** What moved for one asset, or why nothing proves that it moved. */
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
