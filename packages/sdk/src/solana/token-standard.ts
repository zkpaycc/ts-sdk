import type { SolanaAccountInfo, SolanaReader } from '@zkpay/core';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from './programs.js';

const MINT_LENGTH = 82;
const ACCOUNT_TYPE_OFFSET = 165;
const ACCOUNT_TYPE_MINT = 1;

/** The names that `createPayment` takes as the `standard` of a token on Solana. */
export type SolanaTokenStandard = 'spl' | 'token-2022';

function isMint({ data }: SolanaAccountInfo): boolean {
  return data.length === MINT_LENGTH || data[ACCOUNT_TYPE_OFFSET] === ACCOUNT_TYPE_MINT;
}

/**
 * Asks the chain which token program a mint belongs to. `null` when the address is no mint. A
 * payment for a token that zkpay does not list needs it, because the program is part of the id.
 */
export async function readSolanaTokenStandard(
  mint: string,
  reader: Pick<SolanaReader, 'getAccountInfo'>,
): Promise<SolanaTokenStandard | null> {
  const account = await reader.getAccountInfo(mint);
  if (account?.owner === TOKEN_PROGRAM_ID && account.data.length === MINT_LENGTH) return 'spl';
  if (account?.owner === TOKEN_2022_PROGRAM_ID && isMint(account)) return 'token-2022';
  return null;
}
