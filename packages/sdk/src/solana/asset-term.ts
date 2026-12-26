import { concatBytes } from '@zkpay/core/bytes';
import { decodeSolanaPubkeyRaw, formatSolanaAddress, parseSolanaAddress } from './address.js';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from './programs.js';

const TERM_LENGTH = 33;

/** The first byte of an asset term names the token program. */
const TOKEN_PROGRAMS = [
  {
    tokenProgramKind: 'token',
    tokenProgramId: TOKEN_PROGRAM_ID,
    tokenProgramBytes: decodeSolanaPubkeyRaw(TOKEN_PROGRAM_ID),
  },
  {
    tokenProgramKind: 'token-2022',
    tokenProgramId: TOKEN_2022_PROGRAM_ID,
    tokenProgramBytes: decodeSolanaPubkeyRaw(TOKEN_2022_PROGRAM_ID),
  },
] as const;

export type SolanaTokenProgramKind = (typeof TOKEN_PROGRAMS)[number]['tokenProgramKind'];

export interface DecodedSolanaAssetTerm {
  readonly tokenProgramKind: SolanaTokenProgramKind;
  readonly tokenProgramId: typeof TOKEN_PROGRAM_ID | typeof TOKEN_2022_PROGRAM_ID;
  readonly tokenProgramBytes: Uint8Array;
  readonly mintBytes: Uint8Array;
  readonly mint: string;
}

export function decodeSolanaAssetTerm(term: Uint8Array): DecodedSolanaAssetTerm {
  const program = TOKEN_PROGRAMS[term[0] ?? -1];
  if (term.length !== TERM_LENGTH || program === undefined) {
    throw new RangeError('A Solana asset term is the byte 0 or 1 and a mint of 32 bytes');
  }
  const mintBytes = term.slice(1);
  return { ...program, mintBytes, mint: formatSolanaAddress(mintBytes) };
}

export function encodeSolanaAssetTerm(kind: SolanaTokenProgramKind, mint: string): Uint8Array {
  const program = TOKEN_PROGRAMS.findIndex(({ tokenProgramKind }) => tokenProgramKind === kind);
  return concatBytes([Uint8Array.of(program), parseSolanaAddress(mint)]);
}
