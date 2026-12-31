import {
  LEGACY_TRANSACTION_SIZE_LIMIT,
  address,
  createNoopSigner,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  getTransactionMessageSize,
  signTransactionMessageWithSigners,
  type Address,
  type Blockhash,
  type Instruction,
  type Transaction,
  type TransactionSigner,
} from '@solana/kit';
import type { DecodedId, VerifiedAnchor } from '@zkpay/core';
import {
  PaymentFailedError,
  PaymentRefusedError,
  PaymentUnconfirmedError,
  SdkConfigError,
} from '../errors.js';
import { getPayTokenInstruction } from './generated/instructions/index.js';
import {
  getCreateAssociatedTokenIdempotentInstruction,
  getSetComputeUnitLimitInstruction,
  getSetComputeUnitPriceInstruction,
  getTransferCheckedInstruction,
  getTransferSolInstruction,
} from './instructions.js';
import { parseSolanaLogLines } from './logs.js';
import { toAccountInfo, type RpcAccount } from './reader.js';
import { requireSuccess } from './refusal.js';
import type { SolanaRpcLike } from './rpc.js';
import {
  programErrorOf,
  simulate,
  type SimulationResult,
  type TransactionError,
} from './simulation.js';
import {
  deriveDepositAccounts,
  deriveTokenAccounts,
  openDestinationAta,
  sweepNative,
  sweepToken,
  type DepositAccounts,
  type TokenAccounts,
} from './sweep-instructions.js';
import { decodeSolanaTokenAccount } from './token-account.js';
import {
  ANY_LIFETIME,
  composeTransactionMessage,
  type SolanaTransactionLifetime,
} from './transaction.js';

export {
  decodeSolanaPaymentReceipt,
  type DecodedSolanaPaymentReceipt,
  type DecodedSolanaReceiptCredit,
  type DecodedSolanaReceiptSettlement,
  type SolanaReceiptInput,
  type SolanaReceiptTokenBalance,
} from './receipt.js';
export type { SolanaRpcLike } from './rpc.js';

export type SolanaExecutionMode = 'direct-settle' | 'plain-transfer';

export type SolanaPaymentKind = 'pay-native' | 'pay-token' | 'plain-transfer';

export interface SolanaAccountMetaSpec {
  readonly address: string;
  readonly role: number;
}

export interface SolanaInstructionSpec {
  readonly programAddress: string;
  readonly accounts: readonly SolanaAccountMetaSpec[];
  readonly data: Uint8Array;
}

export interface SolanaPaymentPlan {
  readonly executionMode: SolanaExecutionMode;
  readonly kind: SolanaPaymentKind;
  readonly programAddress: string;
  readonly deposit: string;
  readonly destination: string;
  readonly mint: string | null;
  readonly tokenProgramId: string | null;
  readonly amount: bigint;
  readonly computeUnitLimit: number;
  readonly wireSpecs: readonly SolanaInstructionSpec[];
  readonly instructions: readonly Instruction[];
  readonly wireBytesLength: number;
  readonly createsDestinationAta: boolean;
}

export interface PrepareSolanaPaymentParams {
  readonly id: DecodedId;
  readonly anchor: VerifiedAnchor;
  readonly payer: string;
  readonly amount: bigint;
  readonly rpc: SolanaRpcLike;
  readonly payerTokenAccount?: string;
  /** What the transfer hook of a Token-2022 mint needs: its program, its account list and what is in it. */
  readonly hookExtras?: readonly string[];
  readonly computeUnitLimit?: number;
  readonly computeUnitPriceMicroLamports?: bigint;
  readonly priorDepositTokenAccount?: string;
}

const MAX_COMPUTE_UNITS = 1_400_000;
/** For a price and the checks that a wallet adds. Those of Phantom take about 14,400 units. */
const SPARE_COMPUTE_UNITS = 50_000;
const MINT_DECIMALS_OFFSET = 44;
/** The error of Token-2022 when a program moves tokens out of an account whose owner has CPI Guard on. */
const CPI_GUARD_BLOCKS_TRANSFER = 42;

interface PaymentToken extends TokenAccounts {
  readonly decimals: number;
  readonly payerAccount: Address;
  readonly flushedAccount: Address;
  readonly flushedAmount: bigint;
  readonly destinationAtaExists: boolean;
}

interface Payment {
  readonly accounts: DepositAccounts;
  readonly payer: Address;
  readonly amount: bigint;
  /** `null` for SOL. */
  readonly token: PaymentToken | null;
}

function toWireSpec({ programAddress, accounts = [], data }: Instruction): SolanaInstructionSpec {
  return { programAddress, accounts, data: new Uint8Array(data ?? []) };
}

/** Kit refuses two signers for one address, and whoever sends the plan brings their own. */
function withoutSigners(instruction: Instruction): Instruction {
  const { accounts = [] } = instruction;
  return {
    ...instruction,
    accounts: accounts.map((account) => ({ address: account.address, role: account.role })),
  };
}

async function readToken(
  params: PrepareSolanaPaymentParams,
  accounts: DepositAccounts,
  asset: Uint8Array,
): Promise<PaymentToken> {
  const token = deriveTokenAccounts(accounts, asset, params.hookExtras);
  const flushedAccount = address(params.priorDepositTokenAccount ?? token.depositAta);
  const { value } = (await params.rpc.request({
    method: 'getMultipleAccounts',
    params: [
      [token.mint, token.destinationAta, flushedAccount],
      { encoding: 'base64', commitment: 'confirmed' },
    ],
  })) as { readonly value: readonly (RpcAccount | null)[] };
  const [mint, destinationAta, flushed] = value.map((account) => account && toAccountInfo(account));
  const decimals = mint?.data[MINT_DECIMALS_OFFSET];
  if (decimals === undefined) {
    throw new PaymentRefusedError('unknown_token', `${token.mint} is not a token on this network`);
  }
  return {
    ...token,
    decimals,
    payerAccount: address(params.payerTokenAccount ?? token.ataOf(address(params.payer))),
    flushedAccount,
    flushedAmount: (flushed && decodeSolanaTokenAccount(flushed)?.amount) ?? 0n,
    destinationAtaExists: Boolean(destinationAta),
  };
}

async function describePayment(params: PrepareSolanaPaymentParams): Promise<Payment> {
  const { id, anchor, amount } = params;
  const { asset } = id.terms;
  const accounts = deriveDepositAccounts(id, anchor);
  return {
    accounts,
    payer: address(params.payer),
    amount,
    token: asset === undefined ? null : await readToken(params, accounts, asset),
  };
}

function transferToDeposit({ accounts, payer, amount, token }: Payment): Instruction[] {
  const { deposit } = accounts;
  if (token === null) {
    return [getTransferSolInstruction({ source: payer, destination: deposit, lamports: amount })];
  }
  const { mint, decimals, tokenProgram, depositAta, payerAccount, hookExtras } = token;
  return [
    getCreateAssociatedTokenIdempotentInstruction({
      payer,
      ata: depositAta,
      owner: deposit,
      mint,
      tokenProgram,
    }),
    getTransferCheckedInstruction({
      source: payerAccount,
      mint,
      destination: depositAta,
      authority: payer,
      amount,
      decimals,
      tokenProgram,
      hookExtras,
    }),
  ];
}

function payToken(
  { accounts: { program, ...accounts }, payer, amount }: Payment,
  { payerAccount, mint, destinationAta, treasuryAta, tokenProgram, hookExtras }: PaymentToken,
): Instruction {
  const instruction = getPayTokenInstruction(
    {
      ...accounts,
      payer: createNoopSigner(payer),
      payerTokenAccount: payerAccount,
      mint,
      destinationAta,
      treasuryAta,
      tokenProgram,
      amount,
      hookExtras,
    },
    { programAddress: program },
  );
  return withoutSigners(instruction);
}

/** The merchant and the fee get at least one unit of a token each. */
function canBeSplit(amount: bigint): boolean {
  return amount > 1n;
}

function settle(payment: Payment): Instruction[] {
  const { accounts, payer, token } = payment;
  if (token === null) return [...transferToDeposit(payment), sweepNative(accounts)];

  const flush = sweepToken(accounts, token, token.flushedAccount);
  return [
    openDestinationAta(accounts, token, payer),
    ...(canBeSplit(token.flushedAmount) ? [flush] : []),
    payToken(payment, token),
  ];
}

function withComputeBudget(
  units: number,
  price: bigint | undefined,
  instructions: readonly Instruction[],
): Instruction[] {
  return [
    getSetComputeUnitLimitInstruction(units),
    ...(price === undefined ? [] : [getSetComputeUnitPriceInstruction(price)]),
    ...instructions,
  ];
}

function measureWireBytes(payer: Address, instructions: readonly Instruction[]): number {
  const feePayer = createNoopSigner(payer);
  return getTransactionMessageSize(
    composeTransactionMessage({ feePayer, instructions }, ANY_LIFETIME),
  );
}

interface Trial extends SimulationResult {
  /** For the transaction that goes out. */
  readonly computeUnitLimit: number;
}

/** A price counts for the whole limit, so with one the units are measured first and the exact transaction is tried after that. */
async function tryOut(
  { rpc, computeUnitLimit, computeUnitPriceMicroLamports: price }: PrepareSolanaPaymentParams,
  { payer }: Payment,
  payout: readonly Instruction[],
): Promise<Trial> {
  const run = (units: number, unitPrice: bigint | undefined): Promise<SimulationResult> => {
    const instructions = withComputeBudget(units, unitPrice, payout);
    const feePayer = createNoopSigner(payer);
    return simulate(composeTransactionMessage({ feePayer, instructions }, ANY_LIFETIME), rpc);
  };
  const isMeasuredFirst = computeUnitLimit === undefined && price !== undefined;
  const limit = isMeasuredFirst ? limitFor(await run(MAX_COMPUTE_UNITS, 0n)) : computeUnitLimit;
  const trial = await run(limit ?? MAX_COMPUTE_UNITS, price);
  return { ...trial, computeUnitLimit: limit ?? limitFor(trial) };
}

function limitFor({ unitsConsumed }: SimulationResult): number {
  const used = Number(unitsConsumed ?? MAX_COMPUTE_UNITS);
  return Math.min(used + SPARE_COMPUTE_UNITS, MAX_COMPUTE_UNITS);
}

function isStoppedByCpiGuard({ err }: SimulationResult): boolean {
  return err !== null && programErrorOf(err) === CPI_GUARD_BLOCKS_TRANSFER;
}

/** The sweep of a payment in SOL succeeds too when the program leaves the money in the deposit. */
function paysOut({ accounts }: Payment, { logs }: SimulationResult): boolean {
  return parseSolanaLogLines(logs ?? [], accounts.program).some(({ kind }) => kind === 'swept');
}

function toPlan(
  { computeUnitPriceMicroLamports }: PrepareSolanaPaymentParams,
  { accounts, payer, amount, token }: Payment,
  kind: SolanaPaymentKind,
  payout: readonly Instruction[],
  { computeUnitLimit }: Trial,
): SolanaPaymentPlan {
  const instructions = withComputeBudget(computeUnitLimit, computeUnitPriceMicroLamports, payout);
  return {
    executionMode: kind === 'plain-transfer' ? 'plain-transfer' : 'direct-settle',
    kind,
    programAddress: accounts.program,
    deposit: accounts.deposit,
    destination: accounts.destination,
    mint: token?.mint ?? null,
    tokenProgramId: token?.tokenProgram ?? null,
    amount,
    computeUnitLimit,
    wireSpecs: instructions.map(toWireSpec),
    instructions,
    wireBytesLength: measureWireBytes(payer, instructions),
    createsDestinationAta: kind === 'pay-token' && token?.destinationAtaExists === false,
  };
}

/** `null` when the money has to wait in the deposit for a sweep. */
async function planSettlement(
  params: PrepareSolanaPaymentParams,
  payment: Payment,
): Promise<SolanaPaymentPlan | null> {
  const { amount, payer, token } = payment;
  if (token !== null && !canBeSplit(amount)) return null;

  const instructions = settle(payment);
  const { computeUnitPriceMicroLamports } = params;
  const whole = withComputeBudget(MAX_COMPUTE_UNITS, computeUnitPriceMicroLamports, instructions);
  if (measureWireBytes(payer, whole) > LEGACY_TRANSACTION_SIZE_LIMIT) return null;

  const trial = await tryOut(params, payment, instructions);
  if (isStoppedByCpiGuard(trial)) return null;
  requireSuccess(trial);
  if (!paysOut(payment, trial)) return null;
  return toPlan(params, payment, token === null ? 'pay-native' : 'pay-token', instructions, trial);
}

async function planTransfer(
  params: PrepareSolanaPaymentParams,
  payment: Payment,
): Promise<SolanaPaymentPlan> {
  const instructions = transferToDeposit(payment);
  const trial = await tryOut(params, payment, instructions);
  requireSuccess(trial);
  return toPlan(params, payment, 'plain-transfer', instructions, trial);
}

/** Tries the payment on a node, and throws a `PaymentRefusedError` when the network would not take it. */
export async function prepareSolanaPayment(
  params: PrepareSolanaPaymentParams,
): Promise<SolanaPaymentPlan> {
  if (params.amount <= 0n) throw new RangeError('Payment amount must be positive');
  const payment = await describePayment(params);
  return (await planSettlement(params, payment)) ?? planTransfer(params, payment);
}

async function readLifetime(rpc: SolanaRpcLike): Promise<SolanaTransactionLifetime> {
  const { value } = (await rpc.request({
    method: 'getLatestBlockhash',
    params: [{ commitment: 'confirmed' }],
  })) as {
    readonly value: {
      readonly blockhash: Blockhash;
      readonly lastValidBlockHeight: number | string | bigint;
    };
  };
  return {
    blockhash: value.blockhash,
    lastValidBlockHeight: BigInt(value.lastValidBlockHeight),
  };
}

interface TransactionStatus {
  readonly err: TransactionError | null;
}

/** `undefined` when the network does not have the transaction, or nobody can say. */
async function readStatus(
  rpc: SolanaRpcLike,
  signature: string,
): Promise<TransactionStatus | undefined> {
  try {
    const { value } = (await rpc.request({
      method: 'getSignatureStatuses',
      params: [[signature]],
    })) as { readonly value: readonly (TransactionStatus | null)[] };
    return value[0] ?? undefined;
  } catch {
    return undefined;
  }
}

/** An error proves nothing: a node can pass the transaction on and then fail to answer. */
async function submit(rpc: SolanaRpcLike, transaction: Transaction): Promise<string> {
  const wire = getBase64EncodedWireTransaction(transaction);
  const signature = getSignatureFromTransaction(transaction);
  try {
    await rpc.request({
      method: 'sendTransaction',
      params: [wire, { encoding: 'base64', preflightCommitment: 'confirmed' }],
    });
  } catch (cause: unknown) {
    const status = await readStatus(rpc, signature);
    if (status === undefined) throw new PaymentUnconfirmedError(undefined, { cause, signature });
    if (status.err !== null) {
      throw new PaymentFailedError(`its transaction ${signature} failed`, { cause: status.err });
    }
  }
  return signature;
}

export async function sendSolanaPayment({
  plan,
  signer,
  rpc,
  lifetime,
  signAndSend,
}: {
  readonly plan: SolanaPaymentPlan;
  readonly signer?: TransactionSigner;
  readonly rpc?: SolanaRpcLike;
  readonly lifetime?: SolanaTransactionLifetime;
  readonly signAndSend?: (plan: SolanaPaymentPlan) => Promise<string>;
}): Promise<{ readonly signature: string; readonly executionMode: SolanaExecutionMode }> {
  const { executionMode, instructions } = plan;
  if (signAndSend !== undefined) return { signature: await signAndSend(plan), executionMode };
  if (signer === undefined || rpc === undefined) {
    throw new SdkConfigError('sendSolanaPayment needs signAndSend, or a signer and an rpc');
  }
  const message = composeTransactionMessage(
    { feePayer: signer, instructions },
    lifetime ?? (await readLifetime(rpc)),
  );
  const signed = await signTransactionMessageWithSigners(message);
  return { signature: await submit(rpc, signed), executionMode };
}
