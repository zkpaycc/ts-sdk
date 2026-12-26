import {
  DESTINATION_REFUSAL_CODES,
  type DestinationCheck,
  type SolanaAccountInfo,
  type SolanaReader,
} from '@zkpay/core';
import { formatSolanaAddress } from './address.js';
import { SYSTEM_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from './programs.js';

const { executable, tokenAccount, programOwned } = DESTINATION_REFUSAL_CODES.solana;

/** A wallet that never held SOL has no account yet, and that is fine. */
function findRefusal(account: SolanaAccountInfo | null): string | undefined {
  if (account === null) return undefined;
  if (account.executable) return executable;
  const { owner } = account;
  if (owner === TOKEN_PROGRAM_ID || owner === TOKEN_2022_PROGRAM_ID) return tokenAccount;
  return owner === SYSTEM_PROGRAM_ID ? undefined : programOwned;
}

export async function checkDestination(
  destination: Uint8Array,
  reader: SolanaReader,
): Promise<DestinationCheck> {
  try {
    const code = findRefusal(await reader.getAccountInfo(formatSolanaAddress(destination)));
    return code === undefined ? { status: 'accepted' } : { status: 'refused', code };
  } catch (cause: unknown) {
    return { status: 'unchecked', reason: 'reader-failed', cause };
  }
}
