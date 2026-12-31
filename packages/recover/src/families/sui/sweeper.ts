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

function toBatches(coins: readonly SuiCoinObject[]): readonly (readonly SuiCoinObject[])[] {
  const batch = pickSuiSweepCoins(coins);
  if (batch.length === 0) return [];
  const picked = new Set(batch);
  return [batch, ...toBatches(coins.filter((coin) => !picked.has(coin)))];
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
    const addressBalance = amountIn('address-balance', holding);
    if (first.length === 0 && addressBalance <= 1n) return [];
    return [
      { coins: first, addressBalance },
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

  return {
    plan: async (holdings, sender) =>
      (await Promise.all(holdings.map((holding) => planAsset(holding, sender)))).flat(),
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
