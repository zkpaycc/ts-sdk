import type { SolanaAccountInfo } from '@zkpay/core';
import { formatSolanaAddress } from './address.js';
import { readUint64 } from '../little-endian.js';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from './programs.js';

const TOKEN_ACCOUNT_LENGTH = 165;
const MULTISIG_LENGTH = 355;
const MINT_OFFSET = 0;
const OWNER_OFFSET = 32;
const AMOUNT_OFFSET = 64;
const STATE_OFFSET = 108;
const ACCOUNT_TYPE_OFFSET = 165;

const STATE_INITIALIZED = 1;
const STATE_FROZEN = 2;
const ACCOUNT_TYPE_ACCOUNT = 2;

export interface SolanaTokenAccount {
  readonly mint: string;
  readonly owner: string;
  readonly amount: bigint;
}

function isTokenAccount({ data, owner: program }: SolanaAccountInfo): boolean {
  if (program !== TOKEN_PROGRAM_ID && program !== TOKEN_2022_PROGRAM_ID) return false;
  if (data.length < TOKEN_ACCOUNT_LENGTH || data.length === MULTISIG_LENGTH) return false;
  const hasExtensions = data.length > TOKEN_ACCOUNT_LENGTH;
  if (hasExtensions && data[ACCOUNT_TYPE_OFFSET] !== ACCOUNT_TYPE_ACCOUNT) return false;
  const state = data[STATE_OFFSET];
  return state === STATE_INITIALIZED || state === STATE_FROZEN;
}

/** `null` for anything else that a token program holds: a mint, a multisig or an unused account. */
export function decodeSolanaTokenAccount(info: SolanaAccountInfo): SolanaTokenAccount | null {
  if (!isTokenAccount(info)) return null;
  const { data } = info;
  return {
    mint: formatSolanaAddress(data.slice(MINT_OFFSET, OWNER_OFFSET)),
    owner: formatSolanaAddress(data.slice(OWNER_OFFSET, AMOUNT_OFFSET)),
    amount: readUint64(data, AMOUNT_OFFSET),
  };
}
