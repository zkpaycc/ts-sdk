import {
  CORE_TERM_TAGS,
  FAMILY_CODES,
  decodeId,
  encodeId,
  type AssetRef,
  type DecodedId,
  type Deposit,
  type VerifiedAnchor,
} from '@zkpay/core';
import { encodeMinimalUint } from '@zkpay/core/bytes';
import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  decodeSolanaPubkeyRaw,
  deriveSolanaAta,
  encodeSolanaAssetTerm,
  formatSolanaAddress,
  parseSolanaAddress,
  solanaAdapter,
  type SolanaReader,
  type SolanaTokenProgramKind,
} from '../../src/solana/index.js';
import { GENESIS_HASH, PROGRAM_ID } from './cluster.js';

export const MERCHANT = 'GthHv5Dkk15SvJVU1uPhChJDwSEQKpqkqzkgNouJQC2m';
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const PYUSD_MINT = '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo';
export const TOKEN_PROGRAMS = { token: TOKEN_PROGRAM_ID, 'token-2022': TOKEN_2022_PROGRAM_ID };

const NETWORK = `solana:${GENESIS_HASH.slice(0, 32)}`;

export interface SolanaIdOptions {
  readonly genesisHash?: string;
  readonly program?: string;
  readonly destination?: string;
  readonly nonce?: Uint8Array;
  readonly asset?: Uint8Array;
  readonly amount?: bigint;
  readonly scheme?: number;
}

export function makeSolanaId({
  genesisHash = GENESIS_HASH,
  program = PROGRAM_ID,
  destination = MERCHANT,
  nonce = new Uint8Array(16).fill(0x2a),
  asset,
  amount,
  scheme = 1,
}: SolanaIdOptions = {}): DecodedId {
  const text = encodeId({
    family: FAMILY_CODES.solana,
    scheme,
    networkRef: decodeSolanaPubkeyRaw(genesisHash),
    anchor: parseSolanaAddress(program),
    destination: parseSolanaAddress(destination),
    nonce,
    terms: [
      ...(asset === undefined ? [] : [{ tag: CORE_TERM_TAGS.asset, value: asset }]),
      ...(amount === undefined
        ? []
        : [{ tag: CORE_TERM_TAGS.amount, value: encodeMinimalUint(amount) }]),
    ],
  });
  return decodeId(text);
}

export interface SolanaPayment {
  readonly id: DecodedId;
  readonly anchor: VerifiedAnchor;
  readonly deposit: Deposit;
}

export async function makeSolanaPayment(
  reader: SolanaReader,
  options?: SolanaIdOptions,
): Promise<SolanaPayment> {
  const id = makeSolanaId(options);
  const check = await solanaAdapter.checkAnchor(id, { reader });
  if (check.status !== 'verified') throw new Error(`The anchor is ${check.status}`);
  return { id, anchor: check.anchor, deposit: await solanaAdapter.deriveDeposit(id, check.anchor) };
}

export const SOL: AssetRef = { caip19: `${NETWORK}/slip44:501`, raw: null, decimals: 9 };

export function tokenAsset(mint: string, kind: SolanaTokenProgramKind = 'token'): AssetRef {
  return { caip19: `${NETWORK}/token:${mint}`, raw: encodeSolanaAssetTerm(kind, mint), decimals: 6 };
}

export function tokenAccountOf(
  owner: string,
  mint: string,
  kind: SolanaTokenProgramKind = 'token',
): string {
  return deriveSolanaAta(
    parseSolanaAddress(owner),
    parseSolanaAddress(TOKEN_PROGRAMS[kind]),
    parseSolanaAddress(mint),
  ).address;
}

export function hookAccounts(count: number): readonly string[] {
  return Array.from({ length: count }, (_, index) =>
    formatSolanaAddress(new Uint8Array(32).fill(index + 1)),
  );
}
