import type { SolanaAccountInfo } from '@zkpay/core';
import { describe, expect, it } from 'vitest';
import { encodeTokenAccount } from '../../test/solana/litesvm-accounts.js';
import { MERCHANT, PYUSD_MINT, USDC_MINT } from '../../test/solana/payment.js';
import { SYSTEM_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from './programs.js';
import { decodeSolanaTokenAccount } from './token-account.js';

const STATE = 108;
const ACCOUNT_TYPE = 165;
const DATA = encodeTokenAccount({ mint: USDC_MINT, owner: MERCHANT, amount: 42n });

function account(data: Uint8Array, owner: string = TOKEN_PROGRAM_ID): SolanaAccountInfo {
  return { lamports: 2_039_280n, owner, executable: false, data };
}

function withByte(data: Uint8Array, offset: number, value: number): Uint8Array {
  const copy = data.slice();
  copy[offset] = value;
  return copy;
}

describe('decodeSolanaTokenAccount', () => {
  it.each([TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID])('reads an account of %s', (tokenProgram) => {
    expect(decodeSolanaTokenAccount(account(DATA, tokenProgram))).toEqual({
      mint: USDC_MINT,
      owner: MERCHANT,
      amount: 42n,
    });
  });

  it('reads an account with extensions', () => {
    const data = encodeTokenAccount({
      mint: PYUSD_MINT,
      owner: MERCHANT,
      amount: 7n,
      tlv: new Uint8Array(12),
    });
    expect(decodeSolanaTokenAccount(account(data, TOKEN_2022_PROGRAM_ID))).toMatchObject({
      mint: PYUSD_MINT,
      amount: 7n,
    });
  });

  it('reads a frozen account', () => {
    expect(decodeSolanaTokenAccount(account(withByte(DATA, STATE, 2)))).toMatchObject({
      amount: 42n,
    });
  });

  const mint = withByte(withByte(new Uint8Array(200), STATE, 1), ACCOUNT_TYPE, 1);
  const multisig = withByte(withByte(new Uint8Array(355), STATE, 1), ACCOUNT_TYPE, 2);

  it.each([
    ['an account of another program', account(DATA, SYSTEM_PROGRAM_ID)],
    ['an account that is not initialized', account(withByte(DATA, STATE, 0))],
    ['an unknown state', account(withByte(DATA, STATE, 3))],
    ['an account that is too short', account(DATA.subarray(0, 164))],
    ['a mint with extensions', account(mint, TOKEN_2022_PROGRAM_ID)],
    ['a multisig', account(multisig, TOKEN_2022_PROGRAM_ID)],
  ])('is null for %s', (_name, info) => {
    expect(decodeSolanaTokenAccount(info)).toBeNull();
  });
});
