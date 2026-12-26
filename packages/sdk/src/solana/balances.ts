import type { AssetRef, Balance, Deposit, SolanaReader } from '@zkpay/core';
import { decodeSolanaAssetTerm } from './asset-term.js';
import { deriveSolanaAta } from './pda.js';

async function readBalance(
  asset: AssetRef,
  deposit: Deposit,
  reader: SolanaReader,
): Promise<Balance> {
  if (asset.raw === null) {
    const { address } = deposit;
    return { asset, amount: await reader.getBalance(address), account: address };
  }
  const { tokenProgramBytes, mintBytes } = decodeSolanaAssetTerm(asset.raw);
  const { address } = deriveSolanaAta(deposit.raw, tokenProgramBytes, mintBytes);
  const amount = await reader.getTokenAccountBalance(address);
  return { asset, amount: amount ?? 0n, account: address };
}

/** Counts a token only in the associated account of the deposit, which holds nothing until it exists. */
export function readBalances(
  deposit: Deposit,
  assets: readonly AssetRef[],
  reader: SolanaReader,
): Promise<readonly Balance[]> {
  return Promise.all(assets.map((asset) => readBalance(asset, deposit, reader)));
}
