import type { SolanaAccountInfo, SolanaReader } from '@zkpay/core';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from './programs.js';

const MINT_LENGTH = 82;
const ACCOUNT_TYPE_OFFSET = 165;
const ACCOUNT_TYPE_MINT = 1;

export type SolanaTokenStandard = 'spl' | 'token-2022';

function isMint({ data }: SolanaAccountInfo): boolean {
  return data.length === MINT_LENGTH || data[ACCOUNT_TYPE_OFFSET] === ACCOUNT_TYPE_MINT;
}

export async function readSolanaTokenStandard(
  mint: string,
  reader: Pick<SolanaReader, 'getAccountInfo'>,
): Promise<SolanaTokenStandard | null> {
  const account = await reader.getAccountInfo(mint);
  if (account?.owner === TOKEN_PROGRAM_ID && account.data.length === MINT_LENGTH) return 'spl';
  if (account?.owner === TOKEN_2022_PROGRAM_ID && isMint(account)) return 'token-2022';
  return null;
}
