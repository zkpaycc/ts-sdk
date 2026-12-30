import type { Transaction, TransactionArgument } from '@mysten/sui/transactions';
import type { SuiCoinObject } from '@zkpay/core';
import { schemeConstants } from './scheme.js';

export interface SweepTarget {
  readonly packageId: string;
  readonly registryId: string;
  readonly destination: string;
  readonly digest: Uint8Array;
}

export interface SweepCalls {
  readonly sweepCoins: (coinType: string, coins: readonly SuiCoinObject[]) => void;
  readonly sweepBalance: (coinType: string) => void;
  readonly pay: (coinType: string, coin: TransactionArgument) => void;
}

export function createSweepCalls(
  transaction: Transaction,
  { packageId, registryId, destination, digest }: SweepTarget,
): SweepCalls {
  const { registryModule, freezeListObjectId, accumulatorRootObjectId } = schemeConstants();
  const contracts = [transaction.object(registryId), transaction.object(freezeListObjectId)];
  const payment = [
    transaction.pure.address(destination),
    transaction.pure.vector('u8', [...digest]),
  ];

  function call(name: string, coinType: string, funds: TransactionArgument): void {
    transaction.moveCall({
      target: `${packageId}::${registryModule}::${name}`,
      typeArguments: [coinType],
      arguments: [...contracts, funds, ...payment],
    });
  }

  return {
    sweepCoins(coinType, coins) {
      const received = transaction.makeMoveVec({
        type: `0x2::transfer::Receiving<0x2::coin::Coin<${coinType}>>`,
        elements: coins.map(({ coinObjectId, version, digest: objectDigest }) =>
          transaction.receivingRef({ objectId: coinObjectId, version, digest: objectDigest }),
        ),
      });
      call('sweep_coins', coinType, received);
    },
    sweepBalance(coinType) {
      call('sweep_balance', coinType, transaction.object(accumulatorRootObjectId));
    },
    pay(coinType, coin) {
      call('pay', coinType, coin);
    },
  };
}
