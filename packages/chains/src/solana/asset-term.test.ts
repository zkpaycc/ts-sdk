import { describe, expect, it } from 'vitest';
import { PYUSD_MINT, USDC_MINT } from '../../test/solana/payment.js';
import { decodeSolanaAssetTerm, encodeSolanaAssetTerm } from './asset-term.js';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from './programs.js';

describe('the asset term of a Solana token', () => {
  it.each([
    { kind: 'token', mint: USDC_MINT, firstByte: 0, tokenProgramId: TOKEN_PROGRAM_ID },
    { kind: 'token-2022', mint: PYUSD_MINT, firstByte: 1, tokenProgramId: TOKEN_2022_PROGRAM_ID },
  ] as const)('names the program of a $kind mint', ({ kind, mint, firstByte, tokenProgramId }) => {
    const term = encodeSolanaAssetTerm(kind, mint);

    expect(term).toHaveLength(33);
    expect(term[0]).toBe(firstByte);
    expect(decodeSolanaAssetTerm(term)).toMatchObject({
      tokenProgramKind: kind,
      tokenProgramId,
      mint,
    });
  });

  it.each([
    ['an unknown program', Uint8Array.of(2, ...new Uint8Array(32))],
    ['a mint without its program', new Uint8Array(32)],
    ['one byte too many', new Uint8Array(34)],
    ['nothing', new Uint8Array()],
  ])('refuses %s', (_name, term) => {
    expect(() => decodeSolanaAssetTerm(term)).toThrow(RangeError);
  });
});
