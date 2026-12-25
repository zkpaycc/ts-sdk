import { AddressError, type Balance, type Deposit, type SolanaReader } from '@zkpay/core';
import {
  decodeSolanaAssetTerm,
  decodeSolanaTokenAccount,
  parseSolanaAddress,
} from '@zkpay/sdk/solana';
import type { TokenRef } from '../../assets.js';
import { usageError } from '../../errors.js';

function requireAddress(account: string): void {
  try {
    parseSolanaAddress(account);
  } catch (err: unknown) {
    if (err instanceof AddressError) throw usageError('--token-account is no Solana address');
    throw err;
  }
}

/** Refuses every account that the program would reject or skip for this payment. */
export async function readTokenAccount(
  account: string,
  token: TokenRef,
  deposit: Deposit,
  reader: SolanaReader,
): Promise<Balance> {
  requireAddress(account);
  const { tokenProgramId, mint } = decodeSolanaAssetTerm(token.raw);
  const info = await reader.getAccountInfo(account);
  if (info === null) throw usageError('--token-account does not exist');
  if (info.owner !== tokenProgramId) {
    throw usageError(`--token-account belongs to the program ${info.owner}, not to ${tokenProgramId}`);
  }
  const held = decodeSolanaTokenAccount(info);
  if (held === null) throw usageError('--token-account is no token account that is in use');
  if (held.mint !== mint) throw usageError(`--token-account holds ${held.mint}, not ${mint}`);
  if (held.owner !== deposit.address) {
    throw usageError(`--token-account belongs to ${held.owner}, not to the payment address`);
  }
  return { asset: token, amount: held.amount, account };
}
