import { AccountRole, address, type Address, type Instruction } from '@solana/kit';
import { ASSOCIATED_TOKEN_PROGRAM_ID, COMPUTE_BUDGET_PROGRAM_ID, SYSTEM_PROGRAM_ID } from './programs.js';

export const COMPUTE_BUDGET_PROGRAM = address(COMPUTE_BUDGET_PROGRAM_ID);
const SYSTEM_PROGRAM = address(SYSTEM_PROGRAM_ID);
const ASSOCIATED_TOKEN_PROGRAM = address(ASSOCIATED_TOKEN_PROGRAM_ID);

export function getSetComputeUnitLimitInstruction(units: number): Instruction {
  const data = new Uint8Array(5);
  data[0] = 2;
  new DataView(data.buffer).setUint32(1, units, true);
  return { programAddress: COMPUTE_BUDGET_PROGRAM, accounts: [], data };
}

export function getSetComputeUnitPriceInstruction(microLamports: bigint): Instruction {
  const data = new Uint8Array(9);
  data[0] = 3;
  new DataView(data.buffer).setBigUint64(1, microLamports, true);
  return { programAddress: COMPUTE_BUDGET_PROGRAM, accounts: [], data };
}

export function getTransferSolInstruction({
  source,
  destination,
  lamports,
}: {
  readonly source: Address;
  readonly destination: Address;
  readonly lamports: bigint;
}): Instruction {
  const data = new Uint8Array(12);
  const view = new DataView(data.buffer);
  view.setUint32(0, 2, true);
  view.setBigUint64(4, lamports, true);
  return {
    programAddress: SYSTEM_PROGRAM,
    accounts: [
      { address: source, role: AccountRole.WRITABLE_SIGNER },
      { address: destination, role: AccountRole.WRITABLE },
    ],
    data,
  };
}

export function getCreateAssociatedTokenIdempotentInstruction({
  payer,
  ata,
  owner,
  mint,
  tokenProgram,
}: {
  readonly payer: Address;
  readonly ata: Address;
  readonly owner: Address;
  readonly mint: Address;
  readonly tokenProgram: Address;
}): Instruction {
  return {
    programAddress: ASSOCIATED_TOKEN_PROGRAM,
    accounts: [
      { address: payer, role: AccountRole.WRITABLE_SIGNER },
      { address: ata, role: AccountRole.WRITABLE },
      { address: owner, role: AccountRole.READONLY },
      { address: mint, role: AccountRole.READONLY },
      { address: SYSTEM_PROGRAM, role: AccountRole.READONLY },
      { address: tokenProgram, role: AccountRole.READONLY },
    ],
    data: new Uint8Array([1]),
  };
}

export function getTransferCheckedInstruction({
  source,
  mint,
  destination,
  authority,
  amount,
  decimals,
  tokenProgram,
  hookExtras,
}: {
  readonly source: Address;
  readonly mint: Address;
  readonly destination: Address;
  readonly authority: Address;
  readonly amount: bigint;
  readonly decimals: number;
  readonly tokenProgram: Address;
  readonly hookExtras: readonly Address[];
}): Instruction {
  const data = new Uint8Array(10);
  data[0] = 12;
  new DataView(data.buffer).setBigUint64(1, amount, true);
  data[9] = decimals;
  return {
    programAddress: tokenProgram,
    accounts: [
      { address: source, role: AccountRole.WRITABLE },
      { address: mint, role: AccountRole.READONLY },
      { address: destination, role: AccountRole.WRITABLE },
      { address: authority, role: AccountRole.READONLY_SIGNER },
      ...hookExtras.map((extra) => ({ address: extra, role: AccountRole.READONLY })),
    ],
    data,
  };
}
