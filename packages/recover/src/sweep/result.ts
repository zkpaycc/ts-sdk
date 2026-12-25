import type {
  AssetRef,
  SweepAssetSummary,
  SweepOutcome,
  UnconfirmedReason,
} from '@zkpay/core';
import type { FailedDelivery } from '../broadcast.js';
import { describeAsset } from '../output.js';

type Reason =
  | UnconfirmedReason
  | 'balance-unreadable'
  | 'dry-run-failed'
  | 'not-sent'
  | `transaction-${FailedDelivery['kind']}`;

const EXPLANATIONS: Readonly<Record<Reason, string>> = {
  'payout-deferred': 'not forwarded, the destination or the token refuses it',
  'destination-below-rent': 'not forwarded, the destination would hold less than the rent minimum',
  'destination-frozen': 'not forwarded, the token account of the destination is frozen',
  'deposit-token-account-frozen': 'not forwarded, the token account of the payment is frozen',
  'no-record': 'the contract recorded no forward, check the balance',
  'records-truncated': 'the network cut the records off, check the balance',
  'balance-unreadable': 'the balance could not be read',
  'dry-run-failed': 'the dry run failed',
  'not-sent': 'nothing was sent for it',
  'transaction-refused': 'the RPC refused its transaction',
  'transaction-failed': 'its transaction failed',
  'transaction-unknown': 'the outcome of its transaction is not known',
};

/** An asset whose money nobody saw arriving at the merchant. */
export interface OpenAsset {
  readonly asset: AssetRef;
  readonly reason: Reason;
  readonly detail?: string;
}

/** What a sweep forwarded, or would forward, over all of its transactions. */
export interface SweepResult {
  readonly swept: readonly SweepAssetSummary[];
  readonly open: readonly OpenAsset[];
}

export function toResult({ swept, unconfirmed }: SweepOutcome): SweepResult {
  return { swept, open: unconfirmed };
}

function addUp(a: SweepAssetSummary, b: SweepAssetSummary): SweepAssetSummary {
  return {
    asset: a.asset,
    amount: a.amount + b.amount,
    merchant: a.merchant + b.merchant,
    fee: a.fee + b.fee,
  };
}

/** On Sui, one asset can take several transactions. */
export function combineResults(results: readonly SweepResult[]): SweepResult {
  const swept = new Map<string, SweepAssetSummary>();
  for (const each of results.flatMap((result) => result.swept)) {
    const before = swept.get(each.asset.caip19);
    swept.set(each.asset.caip19, before === undefined ? each : addUp(before, each));
  }
  return { swept: [...swept.values()], open: results.flatMap((result) => result.open) };
}

export function toJson({ swept, open }: SweepResult) {
  return {
    assets: swept.map(({ asset, amount, merchant, fee }) => ({
      ...describeAsset(asset),
      amount: String(amount),
      merchant: String(merchant),
      fee: String(fee),
    })),
    unconfirmed: open.map(({ asset, ...why }) => ({ asset: asset.caip19, ...why })),
  };
}

export function toLines({ swept, open }: SweepResult): readonly string[] {
  return [
    ...swept.map(
      ({ asset, amount, merchant, fee }) =>
        `  ${asset.caip19}: total=${String(amount)} merchant=${String(merchant)} fee=${String(fee)}`,
    ),
    ...open.map(({ asset, reason, detail }) => {
      const explanation = EXPLANATIONS[reason];
      return `  ${asset.caip19}: ${explanation}${detail === undefined ? '' : `: ${detail}`}`;
    }),
  ];
}
