import type { AssetRef } from '@zkpay/core';
import { messageOf } from './errors.js';
import type { Holding } from './families/family.js';
import type { OpenPayment } from './payment.js';

export interface UnreadAsset {
  readonly asset: AssetRef;
  readonly problem: string;
}

export interface Holdings {
  readonly held: readonly Holding[];
  readonly unread: readonly UnreadAsset[];
}

function isHolding(read: Holding | UnreadAsset): read is Holding {
  return 'balances' in read;
}

/** Reads each asset on its own, so that one broken token does not hide the others. */
export async function readHoldings(
  { family, connection, deposit }: OpenPayment,
  assets: readonly AssetRef[],
): Promise<Holdings> {
  async function read(asset: AssetRef): Promise<Holding | UnreadAsset> {
    try {
      const balances = await family.adapter.readBalances(deposit, [asset], connection.reader);
      return { asset, balances };
    } catch (err: unknown) {
      return { asset, problem: messageOf(err) };
    }
  }

  const reads = await Promise.all(assets.map(read));
  return {
    held: reads.filter(isHolding),
    unread: reads.filter((each): each is UnreadAsset => !isHolding(each)),
  };
}
