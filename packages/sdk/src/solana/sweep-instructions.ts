import {
  AccountRole,
  address,
  type AccountMeta,
  type Address,
  type Instruction,
  type TransactionSigner,
} from '@solana/kit';
import type { AssetRef } from '@zkpay/core';
import { decodeSolanaPubkeyRaw, formatSolanaAddress } from './address.js';
import { decodeSolanaAssetTerm } from './asset-term.js';
import {
  getSweepNativeInstruction,
  getSweepTokenInstruction,
} from './generated/instructions/index.js';
import { deriveSolanaAta } from './pda.js';
import { ASSOCIATED_TOKEN_PROGRAM_ID, SYSTEM_PROGRAM_ID, TOKEN_PROGRAM_ID } from './programs.js';
import { SOLANA_1_SCHEME } from './schemes/solana-1.gen.js';

const MAX_HOOK_EXTRAS = 20;
const TREASURY = decodeSolanaPubkeyRaw(SOLANA_1_SCHEME.treasury);

export interface SolanaHookExtraAccount {
  readonly address: string;
  readonly isWritable: boolean;
}

export interface TokenSweepOptions {
  /** A token account of the deposit to sweep in place of the associated one. */
  readonly tokenAccount?: string;
  /** What the transfer hook of a Token-2022 mint needs to pay the merchant and the fee. */
  readonly hookExtras?: readonly SolanaHookExtraAccount[];
}

export interface SweepAccounts {
  readonly program: Uint8Array;
  readonly sweeper: TransactionSigner;
  readonly deposit: Uint8Array;
  readonly destination: Uint8Array;
  readonly digest: Uint8Array;
}

export function toAddress(bytes: Uint8Array): Address {
  return address(formatSolanaAddress(bytes));
}

/** The program never passes one of these accounts on as a signer. */
function toHookAccounts(extras: readonly SolanaHookExtraAccount[]): readonly AccountMeta[] {
  const writable = new Map<string, boolean>();
  for (const extra of extras) {
    writable.set(extra.address, extra.isWritable || writable.get(extra.address) === true);
  }
  if (writable.size > MAX_HOOK_EXTRAS) {
    throw new RangeError(
      `The program takes at most ${String(MAX_HOOK_EXTRAS)} hook accounts, not ${String(writable.size)}`,
    );
  }
  return [...writable].map(([account, isWritable]) => ({
    address: address(account),
    role: isWritable ? AccountRole.WRITABLE : AccountRole.READONLY,
  }));
}

function sweepNative({ program, deposit, destination, digest }: SweepAccounts): Instruction {
  return getSweepNativeInstruction(
    {
      deposit: toAddress(deposit),
      destination: toAddress(destination),
      treasury: toAddress(TREASURY),
      systemProgram: address(SYSTEM_PROGRAM_ID),
      digest,
    },
    { programAddress: toAddress(program) },
  );
}

function sweepToken(
  { program, sweeper, deposit, destination, digest }: SweepAccounts,
  assetTerm: Uint8Array,
  { tokenAccount, hookExtras = [] }: TokenSweepOptions,
): Instruction {
  const { mint, mintBytes, tokenProgramId, tokenProgramBytes } = decodeSolanaAssetTerm(assetTerm);
  if (hookExtras.length > 0 && tokenProgramId === TOKEN_PROGRAM_ID) {
    throw new RangeError('Only a Token-2022 mint can have a transfer hook');
  }
  const ataOf = (owner: Uint8Array): Address =>
    address(deriveSolanaAta(owner, tokenProgramBytes, mintBytes).address);
  const instruction = getSweepTokenInstruction(
    {
      sweeper,
      deposit: toAddress(deposit),
      depositTokenAccount: tokenAccount === undefined ? ataOf(deposit) : address(tokenAccount),
      mint: address(mint),
      destination: toAddress(destination),
      destinationAta: ataOf(destination),
      treasuryAta: ataOf(TREASURY),
      tokenProgram: address(tokenProgramId),
      associatedTokenProgram: address(ASSOCIATED_TOKEN_PROGRAM_ID),
      systemProgram: address(SYSTEM_PROGRAM_ID),
      digest,
    },
    { programAddress: toAddress(program) },
  );
  return {
    ...instruction,
    accounts: [...instruction.accounts, ...toHookAccounts(hookExtras)],
  };
}

export function toSweepInstruction(
  accounts: SweepAccounts,
  { raw }: AssetRef,
  options: TokenSweepOptions,
): Instruction {
  if (raw !== null) return sweepToken(accounts, raw, options);
  if (options.tokenAccount !== undefined) {
    throw new RangeError('A token account cannot be set for the native coin');
  }
  return sweepNative(accounts);
}
