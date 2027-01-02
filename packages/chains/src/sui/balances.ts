import type { AssetRef, Balance, Deposit } from '@zkpay/core';
import type { SuiReader } from '../types.js';
import { decodeSuiAssetCoinType } from './coin-type.js';

async function readBalance(
  asset: AssetRef,
  { address }: Deposit,
  reader: SuiReader,
): Promise<Balance> {
  const coinType = decodeSuiAssetCoinType(asset.raw);
  const { coinObjectsBalance, addressBalance } = await reader.getBalance(address, coinType);
  const receivableCoins =
    coinObjectsBalance === 0n
      ? 0n
      : (await reader.listCoins(address, coinType)).reduce((sum, { balance }) => sum + balance, 0n);
  return {
    asset,
    amount: receivableCoins + addressBalance,
    parts: { coinObjects: receivableCoins, addressBalance },
  };
}

export async function readBalances(
  deposit: Deposit,
  assets: readonly AssetRef[],
  reader: SuiReader,
): Promise<readonly Balance[]> {
  return Promise.all(assets.map((asset) => readBalance(asset, deposit, reader)));
}
