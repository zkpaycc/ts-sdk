import type { SuiCoinObject, UnsignedSweep } from '@zkpay/core';
import { decodeSuiAssetCoinType } from '@zkpay/sdk/sui';
import type { SuiGrpcReader } from '@zkpay/sdk/sui/grpc';
import { buildSweep, pickSuiSweepCoins, simulateSweep } from '@zkpay/sdk/sui/sweep';
import type { Holding, SweepPlanOptions, Sweeper, VerifiedPayment } from '../family.js';
import { parseKey } from './key.js';
import { exportSweep, signSweep } from './transaction.js';

interface Part {
  readonly coins: readonly SuiCoinObject[];
  readonly addressBalance: bigint;
}

type Batches = readonly (readonly SuiCoinObject[])[];

/** The contract leaves a batch alone that is worth at most one unit. */
function toBatches(coins: readonly SuiCoinObject[]): Batches {
  const batch = pickSuiSweepCoins(coins);
  if (batch.reduce((sum, { balance }) => sum + balance, 0n) <= 1n) return [];
  const picked = new Set(batch);
  return [batch, ...toBatches(coins.filter((coin) => !picked.has(coin)))];
}

/** Sweeping a small coin stops every transaction that names it, but not the one of the largest. */
function toContestedBatches(coins: readonly SuiCoinObject[]): Batches {
  const [largest] = pickSuiSweepCoins(coins);
  if (largest === undefined || largest.balance <= 1n) return toBatches(coins);
  return [[largest], ...toBatches(coins.filter((coin) => coin !== largest))];
}

function amountIn(form: string, { balances }: Holding): bigint {
  return balances.find((balance) => balance.form === form)?.amount ?? 0n;
}

export function createSweeper(
  { id, anchor, deposit }: VerifiedPayment,
  reader: SuiGrpcReader,
): Sweeper {
  async function toParts(
    holding: Holding,
    { isContested = false }: SweepPlanOptions,
  ): Promise<readonly Part[]> {
    const hasCoins = amountIn('coin-objects', holding) > 1n;
    const coinType = decodeSuiAssetCoinType(holding.asset.raw);
    const coins = hasCoins ? await reader.listCoins(deposit.address, coinType) : [];
    const [first = [], ...others] = isContested ? toContestedBatches(coins) : toBatches(coins);
    return [
      { coins: first, addressBalance: amountIn('address-balance', holding) },
      ...others.map((batch) => ({ coins: batch, addressBalance: 0n })),
    ];
  }

  async function planAsset(
    holding: Holding,
    sender: string,
    options: SweepPlanOptions,
  ): Promise<readonly UnsignedSweep[]> {
    const { asset } = holding;
    const parts = await toParts(holding, options);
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

  return {
    plan: async (holdings, sender, options = {}) =>
      (await Promise.all(holdings.map((holding) => planAsset(holding, sender, options)))).flat(),
    simulate: (sweep) => simulateSweep(sweep, reader),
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
