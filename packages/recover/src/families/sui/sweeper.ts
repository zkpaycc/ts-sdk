import type { SuiCoinObject, UnsignedSweep } from '@zkpay/core';
import { decodeSuiAssetCoinType } from '@zkpay/sdk/sui';
import type { SuiGrpcReader } from '@zkpay/sdk/sui/grpc';
import { buildSweep, pickSuiSweepCoins, simulateSweep } from '@zkpay/sdk/sui/sweep';
import type { Holding, Sweeper, VerifiedPayment } from '../family.js';
import { parseKey } from './key.js';
import { exportSweep, signSweep } from './transaction.js';

interface Part {
  readonly coins: readonly SuiCoinObject[];
  readonly addressBalance: bigint;
}

function sumOf(coins: readonly SuiCoinObject[]): bigint {
  return coins.reduce((sum, { balance }) => sum + balance, 0n);
}

/** The contract leaves a batch alone that is worth at most one unit. */
function toBatches(coins: readonly SuiCoinObject[]): readonly (readonly SuiCoinObject[])[] {
  const batches: (readonly SuiCoinObject[])[] = [];
  let rest = coins;
  while (rest.length > 0) {
    const batch = new Set(pickSuiSweepCoins(rest));
    if (sumOf([...batch]) > 1n) batches.push([...batch]);
    rest = rest.filter((coin) => !batch.has(coin));
  }
  return batches;
}

function amountIn(form: string, { balances }: Holding): bigint {
  return balances.find((balance) => balance.form === form)?.amount ?? 0n;
}

export function createSweeper(
  { id, anchor, deposit }: VerifiedPayment,
  reader: SuiGrpcReader,
): Sweeper {
  async function toParts(holding: Holding): Promise<readonly Part[]> {
    const hasCoins = amountIn('coin-objects', holding) > 1n;
    const coinType = decodeSuiAssetCoinType(holding.asset.raw);
    const coins = hasCoins ? await reader.listCoins(deposit.address, coinType) : [];
    const [first = [], ...others] = toBatches(coins);
    return [
      { coins: first, addressBalance: amountIn('address-balance', holding) },
      ...others.map((batch) => ({ coins: batch, addressBalance: 0n })),
    ];
  }

  async function planAsset(holding: Holding, sender: string): Promise<readonly UnsignedSweep[]> {
    const { asset } = holding;
    const parts = await toParts(holding);
    return await Promise.all(
      parts.map(({ coins, addressBalance }) =>
        buildSweep(id, anchor, [asset], {
          sender,
          coinsByAsset: { [asset.caip19]: coins },
          addressBalancesByAsset: { [asset.caip19]: addressBalance },
        }),
      ),
    );
  }

  async function retryAfterConflict(
    sweep: UnsignedSweep,
    sender: string,
  ): Promise<UnsignedSweep | null> {
    const asset = sweep.summary.assets[0]?.asset;
    if (asset === undefined) return null;
    const coinType = decodeSuiAssetCoinType(asset.raw);
    const [freshCoins, { addressBalance }] = await Promise.all([
      reader.listCoins(deposit.address, coinType),
      reader.getBalance(deposit.address, coinType),
    ]);
    const [largest] = pickSuiSweepCoins(freshCoins);
    const coins = largest !== undefined && largest.balance > 1n ? [largest] : [];
    if (coins.length === 0 && addressBalance <= 1n) return null;
    return buildSweep(id, anchor, [asset], {
      sender,
      coinsByAsset: { [asset.caip19]: coins },
      addressBalancesByAsset: { [asset.caip19]: addressBalance },
    });
  }

  return {
    plan: async (holdings, sender) =>
      (await Promise.all(holdings.map((holding) => planAsset(holding, sender)))).flat(),
    simulate: (sweep) => simulateSweep(sweep, reader),
    retryAfterConflict,
    /** Only one, because each names the exact version of the coin that pays for the gas. */
    exportUnsigned: (sweeps) =>
      Promise.all(sweeps.slice(0, 1).map((sweep) => exportSweep(sweep, reader))),
    parseKey: (secret) => {
      const keypair = parseKey(secret);
      return {
        address: keypair.toSuiAddress(),
        sign: (sweep) => signSweep(sweep, keypair, reader),
      };
    },
  };
}
