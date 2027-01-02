import { Transaction } from '@mysten/sui/transactions';
import {
  computeProtocolFee,
  digest,
  UnsupportedAnchorError,
  type AssetRef,
  type DecodedId,
  type SweepAssetSummary,
  type SweepOptions,
  type UnsignedSweep,
  type VerifiedAnchor,
} from '@zkpay/core';
import { requireDistinctAssets } from '../sweep-assets.js';
import type { SuiCoinObject, SuiReader } from '../types.js';
import { formatSuiAddress, parseSuiAddress } from './address.js';
import { decodeSuiAssetCoinType } from './coin-type.js';
import { pickSuiSweepCoins } from './coins.js';
import { deriveDeposit } from './deposit.js';
import { createSweepCalls } from './sweep-calls.js';
import type { SuiUnsignedSweepPayload } from './transaction.js';

export type { SweepSimulation } from '../sweep-outcome.js';
export { buildCreateRegistryTx, buildImmutablePublishTx, type CreateRegistryParams } from './deploy.js';
export { readSweepOutcome, type SuiEventRecord } from './sweep-outcome.js';
export {
  isSuiReceiveAbort,
  isSuiReceiveRefConflict,
  isSuiSweepConflict,
} from './receive-abort.js';
export { simulateSweep } from './sweep-simulation.js';
export { pickSuiSweepCoins };
export type { SuiUnsignedSweepPayload };

export interface SuiSweepOptions extends SweepOptions {
  readonly reader?: SuiReader;
  /** By CAIP-19 id. */
  readonly coinsByAsset?: Readonly<Record<string, readonly SuiCoinObject[]>>;
  /** By CAIP-19 id. */
  readonly addressBalancesByAsset?: Readonly<Record<string, bigint>>;
  /** Also sweeps an address balance that looks empty, because more can arrive until the sweep runs. */
  readonly includeEmptyBalanceCall?: boolean;
}

interface Holding {
  readonly asset: AssetRef;
  readonly coinType: string;
  readonly coins: readonly SuiCoinObject[];
  readonly addressBalance: bigint;
}

function requirePackageId({ constants }: VerifiedAnchor): string {
  const { packageId } = constants;
  if (typeof packageId === 'string') return packageId;
  throw new UnsupportedAnchorError('The anchor does not name its Sui package', 'not-deployed');
}

async function readHolding(
  asset: AssetRef,
  deposit: string,
  { reader, coinsByAsset, addressBalancesByAsset }: SuiSweepOptions,
): Promise<Holding> {
  const coinType = decodeSuiAssetCoinType(asset.raw);
  const [coins, addressBalance] = await Promise.all([
    coinsByAsset?.[asset.caip19] ?? reader?.listCoins(deposit, coinType) ?? [],
    addressBalancesByAsset?.[asset.caip19] ??
      reader?.getBalance(deposit, coinType).then((balance) => balance.addressBalance) ??
      0n,
  ]);
  return { asset, coinType, coins: pickSuiSweepCoins(coins), addressBalance };
}

function sumOf(coins: readonly SuiCoinObject[]): bigint {
  return coins.reduce((sum, { balance }) => sum + balance, 0n);
}

/** The contract sweeps the coin objects and the address balance apart, and takes its fee from each. */
function summarize({ asset, coins, addressBalance }: Holding): SweepAssetSummary {
  const inCoins = sumOf(coins);
  const parts = [computeProtocolFee(inCoins), computeProtocolFee(addressBalance)] as const;
  return {
    asset,
    amount: inCoins + addressBalance,
    merchant: parts[0].merchant + parts[1].merchant,
    fee: parts[0].fee + parts[1].fee,
  };
}

/**
 * Takes the 500 largest coins of each asset, and those of one unit only when there are no larger ones.
 * The summary is an estimate. Only `readSweepOutcome` says what a sent sweep moved. All assets share
 * one transaction, so one refused coin stops the others.
 */
export async function buildSweep(
  id: DecodedId,
  anchor: VerifiedAnchor,
  assets: readonly AssetRef[],
  options: SuiSweepOptions,
): Promise<UnsignedSweep> {
  requireDistinctAssets(assets);
  const { address: deposit } = deriveDeposit(id, anchor);
  const packageId = requirePackageId(anchor);
  const destination = formatSuiAddress(id.fields.destination);
  const holdings = await Promise.all(assets.map((asset) => readHolding(asset, deposit, options)));

  const transaction = new Transaction();
  transaction.setSender(formatSuiAddress(parseSuiAddress(options.sender)));
  const registryId = formatSuiAddress(anchor.anchor);
  const target = { packageId, registryId, destination, digest: digest(id.payload) };
  const { sweepCoins, sweepBalance } = createSweepCalls(transaction, target);
  for (const { coinType, coins, addressBalance } of holdings) {
    if (sumOf(coins) > 1n) sweepCoins(coinType, coins);
    if (addressBalance > 1n || options.includeEmptyBalanceCall === true) sweepBalance(coinType);
  }
  const payload: SuiUnsignedSweepPayload = { transaction, packageId };
  return {
    family: 'sui',
    payload,
    summary: { deposit, destination, assets: holdings.map(summarize) },
  };
}
