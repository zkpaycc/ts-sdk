import type { UnsignedSweep } from '@zkpay/core';
import { decodeSuiAssetCoinType, type SuiCoinObject } from '@zkpay/chains/sui';
import type { SuiGrpcReader } from '@zkpay/chains/sui/grpc';
import { buildSweep, pickSuiSweepCoins, simulateSweep } from '@zkpay/chains/sui/sweep';
import type { Holding, SweepPlanOptions, Sweeper, VerifiedPayment } from '../family.js';
import { parseKey } from './key.js';
import { exportSweep, signSweep } from './transaction.js';

interface Part {
  readonly coins: readonly SuiCoinObject[];
  readonly addressBalance: bigint;
}

type Batches = readonly (readonly SuiCoinObject[])[];

/** The contract leaves a single unit where it is. */
const LEFT_ALONE = 1n;

function split(coins: readonly SuiCoinObject[], size: number): Batches {
  const batch = pickSuiSweepCoins(coins).slice(0, size);
  if (batch.reduce((sum, { balance }) => sum + balance, 0n) <= LEFT_ALONE) return [];
  const picked = new Set(batch);
  return [batch, ...split(coins.filter((coin) => !picked.has(coin)), size * 2)];
}

/**
 * Whoever sweeps one coin stops every transaction that names it. So contested coins go in batches of
 * 1, 2, 4 and so on, the largest first: small coins then only stop the batches of small coins.
 */
function toBatches(coins: readonly SuiCoinObject[], isContested: boolean): Batches {
  const larger = coins.filter(({ balance }) => balance > LEFT_ALONE);
  if (larger.length === 0) return split(coins, coins.length);
  return split(larger, isContested ? 1 : larger.length);
}

/** The address balance is one more thing that a stranger can sweep first. */
function toParts(batches: Batches, addressBalance: bigint, isContested: boolean): readonly Part[] {
  const goesAlone = isContested && addressBalance > LEFT_ALONE;
  const [first = [], ...others] = goesAlone ? [[], ...batches] : batches;
  return [
    { coins: first, addressBalance },
    ...others.map((coins) => ({ coins, addressBalance: 0n })),
  ];
}

function amountIn(part: 'coinObjects' | 'addressBalance', { balances }: Holding): bigint {
  return balances.reduce((sum, balance) => sum + (balance.parts?.[part] ?? 0n), 0n);
}

export function createSweeper(
  { id, anchor, deposit }: VerifiedPayment,
  reader: SuiGrpcReader,
): Sweeper {
  async function readParts(
    holding: Holding,
    { isContested = false }: SweepPlanOptions,
  ): Promise<readonly Part[]> {
    const hasCoins = amountIn('coinObjects', holding) > LEFT_ALONE;
    const coinType = decodeSuiAssetCoinType(holding.asset.raw);
    const coins = hasCoins ? await reader.listCoins(deposit.address, coinType) : [];
    const batches = toBatches(coins, isContested);
    return toParts(batches, amountIn('addressBalance', holding), isContested);
  }

  async function planAsset(
    holding: Holding,
    sender: string,
    options: SweepPlanOptions,
  ): Promise<readonly UnsignedSweep[]> {
    const { asset } = holding;
    const parts = await readParts(holding, options);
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
