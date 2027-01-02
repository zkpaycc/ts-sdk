import {
  DESTINATION_REFUSAL_CODES,
  type DestinationAccountKind,
  type DestinationCheck,
} from '@zkpay/core';
import type { SolanaAccountInfo, SolanaReader } from '../types.js';
import { formatSolanaAddress } from './address.js';
import { SYSTEM_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from './programs.js';

const { executable, tokenAccount, programOwned } = DESTINATION_REFUSAL_CODES;

function findRefusal(account: SolanaAccountInfo | null): string | undefined {
  if (account === null) return undefined;
  if (account.executable) return executable;
  const { owner } = account;
  if (owner === TOKEN_PROGRAM_ID || owner === TOKEN_2022_PROGRAM_ID) return tokenAccount;
  return owner === SYSTEM_PROGRAM_ID ? undefined : programOwned;
}

function accountKindOf(account: SolanaAccountInfo | null): DestinationAccountKind {
  if (account === null) return 'eoa';
  if (account.executable) return 'contract';
  return account.owner === SYSTEM_PROGRAM_ID ? 'eoa' : 'contract';
}

export async function checkDestination(
  destination: Uint8Array,
  reader: SolanaReader,
): Promise<DestinationCheck> {
  try {
    const account = await reader.getAccountInfo(formatSolanaAddress(destination));
    const code = findRefusal(account);
    const accountKind = accountKindOf(account);
    const funded = account !== null && account.lamports > 0n;
    return code === undefined
      ? { status: 'accepted', accountKind, funded }
      : { status: 'refused', code, accountKind, funded };
  } catch (cause: unknown) {
    return { status: 'unchecked', reason: 'reader-failed', cause };
  }
}
