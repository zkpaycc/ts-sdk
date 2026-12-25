import type { AssetRef } from './adapter.js';
import type { FamilyName } from './id/families/codes.js';

export interface SweepOptions {
  /** Account that signs and pays the network fee. */
  readonly sender: string;
}

export interface SweepAssetSummary {
  readonly asset: AssetRef;
  /** What leaves the deposit: `merchant` plus `fee`. */
  readonly amount: bigint;
  readonly merchant: bigint;
  readonly fee: bigint;
}

export interface UnsignedSweep {
  readonly family: FamilyName;
  /** Transaction or message of the family. Sweep builders never sign it. */
  readonly payload: unknown;
  readonly summary: {
    readonly deposit: string;
    readonly destination: string;
    readonly assets: readonly SweepAssetSummary[];
  };
}

/**
 * Why nothing proves that an asset was paid out:
 * - `payout-deferred`: the destination or the token refused the payout.
 * - `destination-below-rent`, `destination-frozen` and `deposit-token-account-frozen`: the reasons
 *   that the Solana program gives for a refused payout.
 * - `no-record`: the contract recorded nothing for this asset.
 * - `records-truncated`: the network cut the records off before this asset.
 */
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

/** What a sweep moved, taken from what the contract recorded and not from the balances before it. */
export interface SweepOutcome {
  readonly swept: readonly SweepAssetSummary[];
  /** The money of these assets can still be in the deposit. */
  readonly unconfirmed: readonly UnconfirmedAsset[];
}
