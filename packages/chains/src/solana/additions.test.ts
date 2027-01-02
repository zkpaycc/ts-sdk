import { describe, expect, it } from 'vitest';
import { base64 } from '@scure/base';
import { utf8ToBytes } from '@zkpay/core/bytes';
import { PROGRAM_ID } from '../../test/solana/cluster.js';
import { MERCHANT, USDC_MINT } from '../../test/solana/payment.js';
import { decodeSolanaPubkeyRaw, formatSolanaAddress } from './address.js';
import { deriveSolanaDepositPda } from './pda.js';
import { detectAtomicCapability } from './pay.js';
import { decodePaymentReceipt, readSweptTotal } from './receipt.js';
import { readSolanaRentExemption } from './rent.js';

describe('Solana Phase 3A additions', () => {
  it('reports atomic capability as supported', async () => {
    await expect(detectAtomicCapability()).resolves.toBe('supported');
  });

  it('reads rent exemption lamports via JSON-RPC request', async () => {
    const rent = await readSolanaRentExemption(
      {
        request: ({ method, params }) => {
          expect(method).toBe('getMinimumBalanceForRentExemption');
          expect(params).toEqual([165]);
          return Promise.resolve(2_039_280);
        },
      },
      165,
    );
    expect(rent).toBe(2_039_280n);
  });

  it('populates tokenAccount on token receipt credits and sums swept totals', () => {
    const tokenAccount = formatSolanaAddress(new Uint8Array(32).fill(0x77));
    const digestBytes = new Uint8Array(32).fill(0x12);
    const { address: deposit } = deriveSolanaDepositPda(
      decodeSolanaPubkeyRaw(PROGRAM_ID),
      decodeSolanaPubkeyRaw(MERCHANT),
      digestBytes,
    );
    const u64 = (n: bigint) => {
      const b = new Uint8Array(8);
      new DataView(b.buffer).setBigUint64(0, n, true);
      return b;
    };
    const sweptLine = `Program data: ${[
      utf8ToBytes('zkpay.swept'),
      Uint8Array.of(1),
      decodeSolanaPubkeyRaw(USDC_MINT),
      digestBytes,
      decodeSolanaPubkeyRaw(MERCHANT),
      u64(995_000n),
      u64(5_000n),
      Uint8Array.of(0),
    ]
      .map((bytes) => base64.encode(bytes))
      .join(' ')}`;
    const logs = [
      `Program ${PROGRAM_ID} invoke [1]`,
      sweptLine,
      `Program ${PROGRAM_ID} success`,
    ];
    const receipt = decodePaymentReceipt(
      {
        logs,
        accountKeys: [tokenAccount],
        preTokenBalances: [
          { accountIndex: 0, mint: USDC_MINT, owner: MERCHANT, uiTokenAmount: { amount: '10' } },
        ],
        postTokenBalances: [
          { accountIndex: 0, mint: USDC_MINT, owner: MERCHANT, uiTokenAmount: { amount: '25' } },
        ],
      },
      { programId: PROGRAM_ID },
    );
    expect(receipt.credits).toContainEqual({
      to: MERCHANT,
      mint: USDC_MINT,
      amount: 15n,
      tokenAccount,
    });
    expect(readSweptTotal(logs, { programId: PROGRAM_ID, deposit, mint: USDC_MINT })).toBe(
      1_000_000n,
    );
    expect(readSweptTotal(logs, { programId: PROGRAM_ID, deposit, mint: null })).toBe(0n);
  });
});
