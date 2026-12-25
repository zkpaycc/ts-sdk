import { SOLANA_1_SCHEME } from './schemes/solana-1.gen.js';

export interface SolanaSchemeConstants {
  readonly scheme: 1;
  readonly status: 'draft' | 'frozen';
  readonly contractsCommit: string;
  readonly treasury: string;
  readonly programHash: string;
  readonly elfLength: number;
  readonly elfSha256: string;
  readonly sbpfVersion: string;
}

export function schemeConstants(): SolanaSchemeConstants {
  return {
    scheme: 1,
    status: SOLANA_1_SCHEME.status,
    contractsCommit: SOLANA_1_SCHEME.contractsCommit,
    treasury: SOLANA_1_SCHEME.treasury,
    programHash: SOLANA_1_SCHEME.programHash,
    elfLength: SOLANA_1_SCHEME.elfLength,
    elfSha256: SOLANA_1_SCHEME.elfSha256,
    sbpfVersion: SOLANA_1_SCHEME.sbpfVersion,
  };
}
