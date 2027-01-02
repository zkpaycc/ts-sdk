import { address, type Address, type Instruction } from '@solana/kit';
import { digest, type AssetRef, type DecodedId, type VerifiedAnchor } from '@zkpay/core';
import { decodeSolanaPubkeyRaw, formatSolanaAddress } from './address.js';
import { decodeSolanaAssetTerm } from './asset-term.js';
import { deriveDeposit } from './deposit.js';
import {
  getSweepNativeInstruction,
  getSweepTokenInstruction,
} from './generated/instructions/index.js';
import { getCreateAssociatedTokenIdempotentInstruction } from './instructions.js';
import { deriveSolanaAta } from './pda.js';
import { TOKEN_PROGRAM_ID } from './programs.js';
import { SOLANA_1_SCHEME } from './schemes/solana-1.gen.js';

const MAX_HOOK_EXTRAS = 20;
const TREASURY = address(SOLANA_1_SCHEME.treasury);

export interface TokenSweepOptions {
  readonly tokenAccount?: string;
  /**
   * All that the transfer hook of a Token-2022 mint needs for both transfers, to the merchant and to
   * the treasury: its program, its account list and the accounts in it. The hook can't write to them.
   */
  readonly hookExtras?: readonly string[];
}

export interface DepositAccounts {
  readonly program: Address;
  readonly deposit: Address;
  readonly destination: Address;
  readonly digest: Uint8Array;
}

export interface TokenAccounts {
  readonly mint: Address;
  readonly tokenProgram: Address;
  readonly depositAta: Address;
  readonly destinationAta: Address;
  readonly treasuryAta: Address;
  readonly hookExtras: Address[];
  readonly ataOf: (owner: Address) => Address;
}

export function deriveDepositAccounts(id: DecodedId, anchor: VerifiedAnchor): DepositAccounts {
  return {
    deposit: address(deriveDeposit(id, anchor).address),
    program: address(formatSolanaAddress(anchor.anchor)),
    destination: address(formatSolanaAddress(id.fields.destination)),
    digest: digest(id.payload),
  };
}

function toHookExtras(tokenProgram: string, hookExtras: readonly string[]): Address[] {
  const extras = [...new Set(hookExtras)].map((extra) => address(extra));
  if (extras.length > 0 && tokenProgram === TOKEN_PROGRAM_ID) {
    throw new RangeError('Only a Token-2022 mint can have a transfer hook');
  }
  if (extras.length > MAX_HOOK_EXTRAS) {
    throw new RangeError(
      `The program takes at most ${String(MAX_HOOK_EXTRAS)} hook accounts, not ${String(extras.length)}`,
    );
  }
  return extras;
}

export function deriveTokenAccounts(
  { deposit, destination }: DepositAccounts,
  assetTerm: Uint8Array,
  hookExtras: readonly string[] = [],
): TokenAccounts {
  const { mint, mintBytes, tokenProgramId, tokenProgramBytes } = decodeSolanaAssetTerm(assetTerm);
  const ataOf = (owner: Address): Address =>
    address(deriveSolanaAta(decodeSolanaPubkeyRaw(owner), tokenProgramBytes, mintBytes).address);
  return {
    mint: address(mint),
    tokenProgram: address(tokenProgramId),
    depositAta: ataOf(deposit),
    destinationAta: ataOf(destination),
    treasuryAta: ataOf(TREASURY),
    hookExtras: toHookExtras(tokenProgramId, hookExtras),
    ataOf,
  };
}

export function openDestinationAta(
  { destination }: DepositAccounts,
  { destinationAta, mint, tokenProgram }: TokenAccounts,
  payer: Address,
): Instruction {
  return getCreateAssociatedTokenIdempotentInstruction({
    payer,
    ata: destinationAta,
    owner: destination,
    mint,
    tokenProgram,
  });
}

export function sweepNative({ program, ...accounts }: DepositAccounts): Instruction {
  return getSweepNativeInstruction(
    { ...accounts, treasury: TREASURY },
    { programAddress: program },
  );
}

/** The token account of the destination has to exist. */
export function sweepToken(
  { program, ...accounts }: DepositAccounts,
  { mint, depositAta, destinationAta, treasuryAta, tokenProgram, hookExtras }: TokenAccounts,
  tokenAccount: string = depositAta,
): Instruction {
  return getSweepTokenInstruction(
    {
      ...accounts,
      depositTokenAccount: address(tokenAccount),
      mint,
      destinationAta,
      treasuryAta,
      tokenProgram,
      hookExtras,
    },
    { programAddress: program },
  );
}

export function toSweepInstructions(
  accounts: DepositAccounts,
  sweeper: Address,
  { raw }: AssetRef,
  { tokenAccount, hookExtras }: TokenSweepOptions,
): readonly Instruction[] {
  if (raw !== null) {
    const token = deriveTokenAccounts(accounts, raw, hookExtras);
    return [
      openDestinationAta(accounts, token, sweeper),
      sweepToken(accounts, token, tokenAccount),
    ];
  }
  if (tokenAccount !== undefined) {
    throw new RangeError('A token account cannot be set for the native coin');
  }
  return [sweepNative(accounts)];
}
