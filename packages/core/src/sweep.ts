import type { AssetRef } from './adapter.js';
import type { FamilyName } from './id/families/codes.js';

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
