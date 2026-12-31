import { hexToBytes } from '@zkpay/core/bytes';
import { decodeSolanaPubkeyRaw } from './address.js';
import { parseSolanaLogLines, type DecodedSolanaLog } from './logs.js';
import { deriveSolanaDepositPda } from './pda.js';

export interface DecodedSolanaReceiptCredit {
  readonly to: string;
  readonly mint: string | null;
  readonly amount: bigint;
}

export interface DecodedSolanaReceiptSettlement {
  readonly kind: 'swept' | 'deferred';
  readonly deposit: string;
  readonly destination: string;
  readonly mint: string | null;
  readonly merchantAmount: bigint;
  readonly feeAmount: bigint;
  readonly feeTo?: 'treasury' | 'destination';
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
  readonly preBalances?: readonly number[];
  readonly postBalances?: readonly number[];
  readonly preTokenBalances?: readonly SolanaReceiptTokenBalance[];
  readonly postTokenBalances?: readonly SolanaReceiptTokenBalance[];
}

function toSettlement(entry: DecodedSolanaLog, deposit: string): DecodedSolanaReceiptSettlement {
  const { destination } = entry;
  const mint = entry.isNative ? null : entry.mint;
  if (entry.kind === 'swept') {
    const { merchantAmount, fee: feeAmount, feeTo } = entry;
    return { kind: 'swept', deposit, destination, mint, merchantAmount, feeAmount, feeTo };
  }
  const { amountHeld: merchantAmount, reason } = entry;
  return { kind: 'deferred', deposit, destination, mint, merchantAmount, feeAmount: 0n, reason };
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
  if (preBalances === undefined || postBalances === undefined) return [];
  return accountKeys.map((to, index) => ({
    to,
    mint: null,
    amount: BigInt(postBalances[index] ?? 0) - BigInt(preBalances[index] ?? 0),
  }));
}

function tokenChanges({
  preTokenBalances = [],
  postTokenBalances = [],
}: SolanaReceiptInput): readonly DecodedSolanaReceiptCredit[] {
  const changesOf = (rows: readonly SolanaReceiptTokenBalance[], sign: bigint) =>
    rows.flatMap(({ owner, mint, uiTokenAmount }) =>
      owner === undefined ? [] : [{ to: owner, mint, amount: sign * BigInt(uiTokenAmount.amount) }],
    );
  return [...changesOf(preTokenBalances, -1n), ...changesOf(postTokenBalances, 1n)];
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
  for (const { to, mint, amount } of changes) {
    const account = `${to} ${mint ?? 'native'}`;
    sums.set(account, { to, mint, amount: (sums.get(account)?.amount ?? 0n) + amount });
  }
  return [...sums.values()];
}

export function decodeSolanaPaymentReceipt(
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
