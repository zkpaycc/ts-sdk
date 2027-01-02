import { hexToBytes } from '@zkpay/core/bytes';
import { decodeSolanaPubkeyRaw } from './address.js';
import { parseSolanaLogLines, type DecodedSolanaLog, type SolanaFeeTo } from './logs.js';
import { deriveSolanaDepositPda } from './pda.js';
import { SYSTEM_PROGRAM_ID } from './programs.js';

export interface DecodedSolanaReceiptCredit {
  readonly to: string;
  readonly mint: string | null;
  readonly amount: bigint;
  readonly tokenAccount?: string;
}

export interface DecodedSolanaReceiptSettlement {
  readonly kind: 'swept' | 'deferred';
  readonly deposit: string;
  readonly destination: string;
  readonly mint: string | null;
  readonly merchantAmount: bigint;
  readonly feeAmount: bigint;
  readonly feeTo?: SolanaFeeTo;
  readonly reason?: string;
}

export interface DecodedSolanaPaymentReceipt {
  readonly credits: readonly DecodedSolanaReceiptCredit[];
  readonly settlements: readonly DecodedSolanaReceiptSettlement[];
}

export interface SolanaReceiptTokenBalance {
  readonly accountIndex: number;
  readonly mint: string;
  readonly owner?: string;
  readonly uiTokenAmount: { readonly amount: string };
}

export interface SolanaReceiptInput {
  readonly logs: readonly string[];
  readonly accountKeys?: readonly string[];
  readonly preBalances?: readonly number[] | null;
  readonly postBalances?: readonly number[] | null;
  readonly preTokenBalances?: readonly SolanaReceiptTokenBalance[] | null;
  readonly postTokenBalances?: readonly SolanaReceiptTokenBalance[] | null;
}

function toSettlement(entry: DecodedSolanaLog, deposit: string): DecodedSolanaReceiptSettlement {
  const { kind, destination } = entry;
  const payout = { kind, deposit, destination, mint: entry.isNative ? null : entry.mint };
  return entry.kind === 'swept'
    ? { ...payout, merchantAmount: entry.merchantAmount, feeAmount: entry.fee, feeTo: entry.feeTo }
    : { ...payout, merchantAmount: entry.amountHeld, feeAmount: 0n, reason: entry.reason };
}

function readSettlements(
  logs: readonly string[],
  programId: string,
): readonly DecodedSolanaReceiptSettlement[] {
  const program = decodeSolanaPubkeyRaw(programId);
  return parseSolanaLogLines(logs, programId).map((entry) => {
    const destination = decodeSolanaPubkeyRaw(entry.destination);
    const { address } = deriveSolanaDepositPda(program, destination, hexToBytes(entry.digestHex));
    return toSettlement(entry, address);
  });
}

function coinChanges({
  accountKeys = [],
  preBalances,
  postBalances,
}: SolanaReceiptInput): readonly DecodedSolanaReceiptCredit[] {
  if (!preBalances || !postBalances) return [];
  return accountKeys.map((to, index) => ({
    to,
    mint: null,
    amount: BigInt(postBalances[index] ?? 0) - BigInt(preBalances[index] ?? 0),
  }));
}

function tokenChanges({
  accountKeys = [],
  preTokenBalances,
  postTokenBalances,
}: SolanaReceiptInput): readonly DecodedSolanaReceiptCredit[] {
  const changesOf = (rows: readonly SolanaReceiptTokenBalance[], sign: bigint) =>
    rows.flatMap(({ accountIndex, owner, mint, uiTokenAmount }) => {
      if (owner === undefined) return [];
      const tokenAccount = accountKeys[accountIndex];
      return [
        {
          to: owner,
          mint,
          amount: sign * BigInt(uiTokenAmount.amount),
          ...(tokenAccount === undefined ? {} : { tokenAccount }),
        },
      ];
    });
  return [...changesOf(preTokenBalances ?? [], -1n), ...changesOf(postTokenBalances ?? [], 1n)];
}

/** What went through the deposit in the same transaction does not show in its balance. */
function sweptAmounts(
  settlements: readonly DecodedSolanaReceiptSettlement[],
): readonly DecodedSolanaReceiptCredit[] {
  return settlements
    .filter(({ kind }) => kind === 'swept')
    .map(({ deposit: to, mint, merchantAmount, feeAmount }) => ({
      to,
      mint,
      amount: merchantAmount + feeAmount,
    }));
}

function sumUp(changes: readonly DecodedSolanaReceiptCredit[]): DecodedSolanaReceiptCredit[] {
  const sums = new Map<string, DecodedSolanaReceiptCredit>();
  for (const { to, mint, amount, tokenAccount } of changes) {
    const account = `${to} ${mint ?? 'native'}`;
    const prev = sums.get(account);
    const resolvedTokenAccount = tokenAccount ?? prev?.tokenAccount;
    sums.set(account, {
      to,
      mint,
      amount: (prev?.amount ?? 0n) + amount,
      ...(resolvedTokenAccount === undefined ? {} : { tokenAccount: resolvedTokenAccount }),
    });
  }
  return [...sums.values()];
}

export function decodePaymentReceipt(
  input: SolanaReceiptInput,
  { programId, deposit }: { readonly programId: string; readonly deposit?: string },
): DecodedSolanaPaymentReceipt {
  const isWanted = (account: string): boolean => deposit === undefined || account === deposit;
  const settlements = readSettlements(input.logs, programId).filter((settlement) =>
    isWanted(settlement.deposit),
  );
  const changes = [...coinChanges(input), ...tokenChanges(input), ...sweptAmounts(settlements)];
  const credits = sumUp(changes.filter(({ to }) => isWanted(to))).filter(({ amount }) => amount > 0n);
  return { credits, settlements };
}

export function readSweptTotal(
  logs: readonly string[],
  context: {
    readonly programId: string;
    readonly deposit: string;
    readonly mint: string | null;
  },
): bigint {
  const expectedMint = context.mint ?? SYSTEM_PROGRAM_ID;
  const program = decodeSolanaPubkeyRaw(context.programId);
  let total = 0n;
  for (const record of parseSolanaLogLines(logs, context.programId)) {
    if (record.kind !== 'swept') continue;
    const recordMint = record.isNative ? SYSTEM_PROGRAM_ID : record.mint;
    if (recordMint !== expectedMint) continue;
    const destination = decodeSolanaPubkeyRaw(record.destination);
    const { address } = deriveSolanaDepositPda(program, destination, hexToBytes(record.digestHex));
    if (address !== context.deposit) continue;
    total += record.merchantAmount + record.fee;
  }
  return total;
}
