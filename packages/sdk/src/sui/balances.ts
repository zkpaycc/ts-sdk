import type { AssetRef, Balance, Deposit, SuiReader } from '@zkpay/core';
import { decodeSuiAssetCoinType } from './coin-type.js';

async function readBalance(
  asset: AssetRef,
  { address }: Deposit,
  reader: SuiReader,
): Promise<readonly Balance[]> {
  const coinType = decodeSuiAssetCoinType(asset.raw);
  const { coinObjectsBalance, addressBalance } = await reader.getBalance(address, coinType);
  const receivableCoins =
    coinObjectsBalance === 0n
      ? 0n
      : (await reader.listCoins(address, coinType)).reduce((sum, { balance }) => sum + balance, 0n);
  return [
    { asset, amount: receivableCoins, form: 'coin-objects' },
    { asset, amount: addressBalance, form: 'address-balance' },
  ];
}

export async function readBalances(
  deposit: Deposit,
  assets: readonly AssetRef[],
  reader: SuiReader,
): Promise<readonly Balance[]> {
  return (await Promise.all(assets.map((asset) => readBalance(asset, deposit, reader)))).flat();
}
