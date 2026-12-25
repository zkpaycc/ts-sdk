import type { AssetRef, Balance, Deposit, SuiReader } from '@zkpay/core';
import { decodeSuiAssetCoinType } from './coin-type.js';

async function readBalance(
  asset: AssetRef,
  { address }: Deposit,
  reader: SuiReader,
): Promise<readonly Balance[]> {
  const coinType = decodeSuiAssetCoinType(asset.raw);
  const { coinObjectsBalance, addressBalance } = await reader.getBalance(address, coinType);
  return [
    { asset, amount: coinObjectsBalance, form: 'coin-objects' },
    { asset, amount: addressBalance, form: 'address-balance' },
  ];
}

/** Sui holds money in two forms, so each asset has two rows. */
export async function readBalances(
  deposit: Deposit,
  assets: readonly AssetRef[],
  reader: SuiReader,
): Promise<readonly Balance[]> {
  return (await Promise.all(assets.map((asset) => readBalance(asset, deposit, reader)))).flat();
}
