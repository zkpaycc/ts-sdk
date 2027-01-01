import { describe, expect, it } from 'vitest';
import { PROGRAM_ID } from '../../test/solana/cluster.js';
import { DIGEST, NATIVE, call, record, u64 } from '../../test/solana/log-lines.js';
import { MERCHANT, PYUSD_MINT, USDC_MINT } from '../../test/solana/payment.js';
import { formatSolanaAddress, parseSolanaAddress } from './address.js';
import { deriveSolanaDepositPda } from './pda.js';
import { decodeSolanaPaymentReceipt } from './receipt.js';

const DEPOSIT = formatSolanaAddress(new Uint8Array(32).fill(0x61));
const PAYER = formatSolanaAddress(new Uint8Array(32).fill(0x62));
const TREASURY = formatSolanaAddress(new Uint8Array(32).fill(0x63));
const OTHER_PROGRAM = formatSolanaAddress(new Uint8Array(32).fill(0x64));
const TO_TREASURY = Uint8Array.of(0);
/** The one that `record` is about. */
const { address: RECORDED_DEPOSIT } = deriveSolanaDepositPda(
  parseSolanaAddress(PROGRAM_ID),
  parseSolanaAddress(MERCHANT),
  DIGEST,
);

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

    expect(decodeSolanaPaymentReceipt({ logs }, { programId: PROGRAM_ID })).toEqual({
      credits: [],
      settlements: [
        {
          kind: 'deferred',
          deposit: RECORDED_DEPOSIT,
          destination: MERCHANT,
          mint: null,
          merchantAmount: 77n,
          feeAmount: 0n,
          reason: 'destination-below-rent',
        },
      ],
    });
  });

  it('credits the deposit once for tokens that go on to the merchant at once', () => {
    const waiting = 200_000n;
    const swept = parseSolanaAddress(USDC_MINT);
    const sweep = record('zkpay.swept', swept, u64(1_194_000n), u64(6_000n), TO_TREASURY);
    const receipt = {
      logs: call(PROGRAM_ID, 1, sweep),
      preTokenBalances: [
        tokenBalance(1, USDC_MINT, '5000000', PAYER),
        tokenBalance(2, USDC_MINT, String(waiting), RECORDED_DEPOSIT),
      ],
      postTokenBalances: [
        tokenBalance(1, USDC_MINT, '4000000', PAYER),
        tokenBalance(3, USDC_MINT, '1194000', MERCHANT),
        tokenBalance(4, USDC_MINT, '6000', TREASURY),
      ],
    };

    const { credits, settlements } = decodeSolanaPaymentReceipt(receipt, { programId: PROGRAM_ID });

    expect(credits).toEqual([
      { to: RECORDED_DEPOSIT, mint: USDC_MINT, amount: 1_000_000n },
      { to: MERCHANT, mint: USDC_MINT, amount: 1_194_000n },
      { to: TREASURY, mint: USDC_MINT, amount: 6_000n },
    ]);
    expect(settlements).toMatchObject([
      { deposit: RECORDED_DEPOSIT, mint: USDC_MINT, merchantAmount: 1_194_000n, feeAmount: 6_000n },
    ]);
  });

  it('believes no record that another program wrote', () => {
    const real = record('zkpay.swept', NATIVE, u64(995n), u64(5n), TO_TREASURY);
    const forged = record('zkpay.swept', NATIVE, u64(1_990_000n), u64(10_000n), TO_TREASURY);
    const logs = [...call(OTHER_PROGRAM, 1, forged), ...call(PROGRAM_ID, 1, real)];

    expect(decodeSolanaPaymentReceipt({ logs }, { programId: PROGRAM_ID })).toMatchObject({
      credits: [{ to: RECORDED_DEPOSIT, mint: null, amount: 1_000n }],
      settlements: [{ merchantAmount: 995n, feeAmount: 5n }],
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
