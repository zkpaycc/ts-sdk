import type { SolanaAccountInfo } from '@zkpay/core';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from './constants.js';
import { formatSolanaAddress } from './pda.js';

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

/**
 * Decodes an initialized or frozen token account held by the Token or Token-2022 program.
 * Returns `null` for anything else those programs hold (mint, multisig, uninitialized account).
 */
export function decodeSolanaTokenAccount(info: SolanaAccountInfo): SolanaTokenAccount | null {
  const { data, owner: holder } = info;
  if (holder !== TOKEN_PROGRAM_ID && holder !== TOKEN_2022_PROGRAM_ID) {
    return null;
  }
  if (data.length < TOKEN_ACCOUNT_LENGTH || data.length === MULTISIG_LENGTH) {
    return null;
  }
  if (data.length > TOKEN_ACCOUNT_LENGTH && data[ACCOUNT_TYPE_OFFSET] !== ACCOUNT_TYPE_ACCOUNT) {
    return null;
  }
  const state = data[STATE_OFFSET];
  if (state !== STATE_INITIALIZED && state !== STATE_FROZEN) {
    return null;
  }
  return {
    mint: formatSolanaAddress(data.subarray(MINT_OFFSET, MINT_OFFSET + 32)),
    owner: formatSolanaAddress(data.subarray(OWNER_OFFSET, OWNER_OFFSET + 32)),
    amount: new DataView(data.buffer, data.byteOffset + AMOUNT_OFFSET, 8).getBigUint64(0, true),
  };
}
