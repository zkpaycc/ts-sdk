import { describe, expect, it } from 'vitest';
import { PROGRAM_ID } from '../../test/solana/cluster.js';
import { DIGEST, NATIVE, call, record, u64 } from '../../test/solana/log-lines.js';
import { MERCHANT, PYUSD_MINT, USDC_MINT } from '../../test/solana/payment.js';
import { formatSolanaAddress, parseSolanaAddress } from './address.js';
import { deriveSolanaDepositPda } from './pda.js';
import { decodeSolanaPaymentReceipt } from './receipt.js';

const DEPOSIT = formatSolanaAddress(new Uint8Array(32).fill(0x61));
const PAYER = formatSolanaAddress(new Uint8Array(32).fill(0x62));

function tokenBalance(accountIndex: number, mint: string, amount: string, owner: string) {
  return { accountIndex, mint, uiTokenAmount: { amount }, owner };
}

describe('decodeSolanaPaymentReceipt', () => {
  const coins = {
    logs: [],
    accountKeys: [PAYER, DEPOSIT, MERCHANT],
    preBalances: [9_000, 100, 50],
    postBalances: [6_000, 2_100, 1_050],
  };
  const tokens = {
    logs: [],
    preTokenBalances: [
      tokenBalance(1, USDC_MINT, '900', PAYER),
      tokenBalance(2, USDC_MINT, '10', DEPOSIT),
    ],
    postTokenBalances: [
      tokenBalance(1, USDC_MINT, '100', PAYER),
      tokenBalance(2, USDC_MINT, '500', DEPOSIT),
      tokenBalance(3, USDC_MINT, '310', DEPOSIT),
      tokenBalance(4, PYUSD_MINT, '7', MERCHANT),
      { accountIndex: 5, mint: PYUSD_MINT, uiTokenAmount: { amount: '1' } },
    ],
  };

  it('credits the accounts that gained coins', () => {
    expect(decodeSolanaPaymentReceipt(coins, { programId: PROGRAM_ID }).credits).toEqual([
      { to: DEPOSIT, mint: null, amount: 2_000n },
      { to: MERCHANT, mint: null, amount: 1_000n },
    ]);
  });

  it('credits the owner of all token accounts together', () => {
    expect(decodeSolanaPaymentReceipt(tokens, { programId: PROGRAM_ID }).credits).toEqual([
      { to: DEPOSIT, mint: USDC_MINT, amount: 800n },
      { to: MERCHANT, mint: PYUSD_MINT, amount: 7n },
    ]);
  });

  it('says why the money stays in the deposit', () => {
    const deferred = record('zkpay.deferred', NATIVE, u64(77n), Uint8Array.of(1));
    const logs = call(PROGRAM_ID, 1, deferred);
    const { address: deposit } = deriveSolanaDepositPda(
      parseSolanaAddress(PROGRAM_ID),
      parseSolanaAddress(MERCHANT),
      DIGEST,
    );

    expect(decodeSolanaPaymentReceipt({ logs }, { programId: PROGRAM_ID })).toEqual({
      credits: [],
      settlements: [
        {
          kind: 'deferred',
          deposit,
          destination: MERCHANT,
          mint: null,
          merchantAmount: 77n,
          feeAmount: 0n,
          reason: 'destination-below-rent',
        },
      ],
    });
  });

  it('takes the null of a node that kept no balances', () => {
    const empty = {
      logs: [],
      accountKeys: [DEPOSIT],
      preBalances: null,
      postBalances: null,
      preTokenBalances: null,
      postTokenBalances: null,
    };

    expect(decodeSolanaPaymentReceipt(empty, { programId: PROGRAM_ID })).toEqual({
      credits: [],
      settlements: [],
    });
  });

  it('credits only the deposit that it is asked for', () => {
    const context = { programId: PROGRAM_ID, deposit: DEPOSIT };

    expect(decodeSolanaPaymentReceipt({ ...coins, ...tokens }, context).credits).toEqual([
      { to: DEPOSIT, mint: null, amount: 2_000n },
      { to: DEPOSIT, mint: USDC_MINT, amount: 800n },
    ]);
  });
});
