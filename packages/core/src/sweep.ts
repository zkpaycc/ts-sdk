import type { AssetRef } from './adapter.js';
import type { FamilyName } from './id/families/codes.js';

/** Minimum amount worth sweeping (amounts of 0 or 1 leave nothing for the merchant after fee). */
export const MIN_SWEEPABLE_AMOUNT = 2n;

export type SweepSimulation =
  | {
      readonly ok: true;
      /** `null` when the network accepts the sweep but does not show what it would move. */
      readonly outcome: SweepOutcome | null;
    }
  | { readonly ok: false; readonly error: string; readonly conflict?: boolean };

export interface SweepOptions {
  readonly sender: string;
}

export interface SweepAssetSummary {
  readonly asset: AssetRef;
  /** `merchant` plus `fee`. */
  readonly amount: bigint;
  readonly merchant: bigint;
  readonly fee: bigint;
}

export interface UnsignedSweep {
  readonly family: FamilyName;
  readonly payload: unknown;
  readonly summary: {
    readonly deposit: string;
    readonly destination: string;
    readonly assets: readonly SweepAssetSummary[];
  };
}

export type UnconfirmedReason =
  | 'payout-deferred'
  | 'destination-below-rent'
  | 'destination-frozen'
  | 'deposit-token-account-frozen'
  | 'no-record'
  | 'records-truncated';

export interface UnconfirmedAsset {
  readonly asset: AssetRef;
  readonly reason: UnconfirmedReason;
}

export interface SweepOutcome {
  readonly swept: readonly SweepAssetSummary[];
  /** A sweep can succeed without moving these. Their money can still be in the deposit. */
  readonly unconfirmed: readonly UnconfirmedAsset[];
}
