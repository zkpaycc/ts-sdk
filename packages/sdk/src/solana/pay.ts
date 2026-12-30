import {
  LEGACY_TRANSACTION_SIZE_LIMIT,
  address,
  createNoopSigner,
  getBase64EncodedWireTransaction,
  getTransactionMessageSize,
  signTransactionMessageWithSigners,
  type Address,
  type Blockhash,
  type Instruction,
  type TransactionSigner,
} from '@solana/kit';
import type { DecodedId, VerifiedAnchor } from '@zkpay/core';
import { hexToBytes } from '@zkpay/core/bytes';
import { decodeSolanaPubkeyRaw } from './address.js';
import { getPayTokenInstruction } from './generated/instructions/index.js';
import {
  getCreateAssociatedTokenIdempotentInstruction,
  getSetComputeUnitLimitInstruction,
  getSetComputeUnitPriceInstruction,
  getTransferCheckedInstruction,
  getTransferSolInstruction,
} from './instructions.js';
import { parseSolanaLogLines } from './logs.js';
import { deriveSolanaDepositPda } from './pda.js';
import { toAccountInfo, type RpcAccount } from './reader.js';
import { computeFreshDestinationMinimum } from './rent.js';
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
  toSimulationRequest,
  type SolanaTransactionLifetime,
} from './transaction.js';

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
  readonly computeUnitLimit: number | null;
  readonly wireSpecs: readonly SolanaInstructionSpec[];
  readonly instructions: readonly Instruction[];
  readonly fallbackWireSpecs: readonly SolanaInstructionSpec[];
  readonly wireBytesLength: number;
  readonly createsDestinationAta: boolean;
}

export interface SolanaRpcLike {
  request(args: { readonly method: string; readonly params?: readonly unknown[] }): Promise<unknown>;
}

export interface PrepareSolanaPaymentParams {
  readonly id: DecodedId;
  readonly anchor: VerifiedAnchor;
  readonly payer: string;
  readonly amount: bigint;
  readonly rpc?: SolanaRpcLike;
  readonly payerTokenAccount?: string;
  readonly mintDecimals?: number;
  /** What the transfer hook of a Token-2022 mint needs: its program, its account list and what is in it. */
  readonly hookExtras?: readonly string[];
  readonly computeUnitLimit?: number;
  readonly computeUnitPriceMicroLamports?: bigint;
  readonly priorDepositBalance?: bigint;
  readonly priorDepositTokenAccount?: string;
  /**
   * Without an `rpc`, set this and `rentMinimumEmpty` for a payment in SOL. Otherwise the plan counts
   * on the merchant's wallet being there, and a tiny payment to a new one stays in the deposit.
   */
  readonly destinationExists?: boolean;
  readonly destinationAtaExists?: boolean;
  readonly rentMinimumEmpty?: bigint;
  readonly simulate?: boolean;
}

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

const DEFAULT_NATIVE_CU = 40_000;
const DEFAULT_TOKEN_CU = 120_000;
const DEFAULT_HOOK_CU = 350_000;
const MAX_SIMULATION_CU = 1_400_000;
const CU_HEADROOM_NUMERATOR = 120;
const CU_HEADROOM_DENOMINATOR = 100;
const DEFAULT_MINT_DECIMALS = 6;
const MINT_DECIMALS_OFFSET = 44;

interface PaymentToken extends TokenAccounts {
  readonly payerAccount: Address;
  readonly flushedAccount: Address;
}

interface Payment {
  readonly accounts: DepositAccounts;
  readonly payer: Address;
  readonly amount: bigint;
  /** `null` for SOL. */
  readonly token: PaymentToken | null;
}

interface ChainFacts {
  readonly destinationExists: boolean | undefined;
  readonly destinationAtaExists: boolean | undefined;
  readonly priorDepositBalance: bigint;
  readonly mintDecimals: number | undefined;
  readonly rentMinimumEmpty: bigint | undefined;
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

function describePayment(params: PrepareSolanaPaymentParams): Payment {
  const { id, anchor, amount } = params;
  const accounts = deriveDepositAccounts(id, anchor);
  const payment = { accounts, payer: address(params.payer), amount };
  const { asset } = id.terms;
  if (asset === undefined) return { ...payment, token: null };

  const token = deriveTokenAccounts(accounts, asset, params.hookExtras);
  return {
    ...payment,
    token: {
      ...token,
      payerAccount: address(params.payerTokenAccount ?? token.ataOf(payment.payer)),
      flushedAccount: address(params.priorDepositTokenAccount ?? token.depositAta),
    },
  };
}

async function readChainFacts(
  params: PrepareSolanaPaymentParams,
  { accounts, token }: Payment,
): Promise<ChainFacts> {
  const { rpc, destinationExists, destinationAtaExists, priorDepositBalance } = params;
  const { mintDecimals, rentMinimumEmpty } = params;
  if (rpc === undefined) {
    return {
      destinationExists,
      destinationAtaExists,
      priorDepositBalance: priorDepositBalance ?? 0n,
      mintDecimals,
      rentMinimumEmpty,
    };
  }
  const addresses = [
    accounts.destination,
    accounts.deposit,
    ...(token === null ? [] : [token.mint, token.destinationAta, token.flushedAccount]),
  ];
  const [{ value }, rent] = await Promise.all([
    rpc.request({
      method: 'getMultipleAccounts',
      params: [addresses, { encoding: 'base64', commitment: 'confirmed' }],
    }) as Promise<{ readonly value: readonly (RpcAccount | null)[] }>,
    token === null && rentMinimumEmpty === undefined
      ? (rpc.request({
          method: 'getMinimumBalanceForRentExemption',
          params: [0],
        }) as Promise<number>)
      : undefined,
  ]);
  const [destination, deposit, mint, destinationAta, flushedAccount] = value.map(
    (account) => account && toAccountInfo(account),
  );
  const held =
    token === null
      ? deposit?.lamports
      : flushedAccount && decodeSolanaTokenAccount(flushedAccount)?.amount;
  return {
    destinationExists: destinationExists ?? Boolean(destination),
    destinationAtaExists: destinationAtaExists ?? Boolean(destinationAta),
    priorDepositBalance: priorDepositBalance ?? held ?? 0n,
    mintDecimals: mintDecimals ?? mint?.data[MINT_DECIMALS_OFFSET],
    rentMinimumEmpty: rent === undefined ? rentMinimumEmpty : BigInt(rent),
  };
}

function transferToDeposit(
  { accounts, payer, amount, token }: Payment,
  { mintDecimals = DEFAULT_MINT_DECIMALS }: ChainFacts,
): Instruction[] {
  const { deposit } = accounts;
  if (token === null) {
    return [getTransferSolInstruction({ source: payer, destination: deposit, lamports: amount })];
  }
  const { mint, tokenProgram, depositAta, payerAccount, hookExtras } = token;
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
      decimals: mintDecimals,
      tokenProgram,
      hookExtras,
    }),
  ];
}

/** Below these amounts the program pays nothing out. */
function canSettle({ amount, token }: Payment, facts: ChainFacts): boolean {
  if (token !== null) return amount > 1n;
  const { destinationExists, rentMinimumEmpty, priorDepositBalance } = facts;
  const swept = amount + priorDepositBalance;
  return destinationExists === false && rentMinimumEmpty !== undefined
    ? swept >= computeFreshDestinationMinimum(rentMinimumEmpty)
    : swept > 1n;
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

function settle(payment: Payment, facts: ChainFacts): Instruction[] {
  const { accounts, payer, token } = payment;
  if (token === null) return [...transferToDeposit(payment, facts), sweepNative(accounts)];

  const flush = sweepToken(accounts, token, token.flushedAccount);
  return [
    openDestinationAta(accounts, token, payer),
    ...(facts.priorDepositBalance > 1n ? [flush] : []),
    payToken(payment, token),
  ];
}

function measureWireBytes(payer: Address, instructions: readonly Instruction[]): number {
  const feePayer = createNoopSigner(payer);
  return getTransactionMessageSize(
    composeTransactionMessage({ feePayer, instructions }, ANY_LIFETIME),
  );
}

async function simulateUnits(
  { rpc }: PrepareSolanaPaymentParams,
  payer: Address,
  instructions: readonly Instruction[],
): Promise<number | null> {
  if (rpc === undefined) return null;
  const message = composeTransactionMessage(
    {
      feePayer: createNoopSigner(payer),
      instructions: [getSetComputeUnitLimitInstruction(MAX_SIMULATION_CU), ...instructions],
    },
    ANY_LIFETIME,
  );
  const { value } = (await rpc.request(toSimulationRequest(message))) as {
    readonly value?: { readonly err?: unknown; readonly unitsConsumed?: number };
  };
  if (value?.err != null || typeof value?.unitsConsumed !== 'number') return null;
  return Math.ceil((value.unitsConsumed * CU_HEADROOM_NUMERATOR) / CU_HEADROOM_DENOMINATOR);
}

function defaultUnits({ token }: Payment): number {
  if (token === null) return DEFAULT_NATIVE_CU;
  return token.hookExtras.length > 0 ? DEFAULT_HOOK_CU : DEFAULT_TOKEN_CU;
}

async function chooseUnitLimit(
  params: PrepareSolanaPaymentParams,
  payment: Payment,
  settlement: readonly Instruction[],
): Promise<number> {
  if (params.computeUnitLimit !== undefined) return params.computeUnitLimit;
  const simulated =
    params.simulate === false ? null : await simulateUnits(params, payment.payer, settlement);
  return simulated ?? defaultUnits(payment);
}

export async function prepareSolanaPayment(
  params: PrepareSolanaPaymentParams,
): Promise<SolanaPaymentPlan> {
  if (params.amount <= 0n) throw new RangeError('Payment amount must be positive');
  const payment = describePayment(params);
  const facts = await readChainFacts(params, payment);
  const { accounts, payer, amount, token } = payment;

  const transfer = transferToDeposit(payment, facts);
  const common = {
    programAddress: accounts.program,
    deposit: accounts.deposit,
    destination: accounts.destination,
    mint: token?.mint ?? null,
    tokenProgramId: token?.tokenProgram ?? null,
    amount,
    fallbackWireSpecs: transfer.map(toWireSpec),
  };
  const planTransfer = (): SolanaPaymentPlan => ({
    ...common,
    executionMode: 'plain-transfer',
    kind: 'plain-transfer',
    computeUnitLimit: null,
    wireSpecs: common.fallbackWireSpecs,
    instructions: transfer,
    wireBytesLength: measureWireBytes(payer, transfer),
    createsDestinationAta: false,
  });
  if (!canSettle(payment, facts)) return planTransfer();

  const settlement = settle(payment, facts);
  const { computeUnitPriceMicroLamports: price } = params;
  const withUnitLimit = (units: number): Instruction[] => [
    getSetComputeUnitLimitInstruction(units),
    ...(price === undefined ? [] : [getSetComputeUnitPriceInstruction(price)]),
    ...settlement,
  ];
  const wireBytesLength = measureWireBytes(payer, withUnitLimit(MAX_SIMULATION_CU));
  if (wireBytesLength > LEGACY_TRANSACTION_SIZE_LIMIT) return planTransfer();

  const computeUnitLimit = await chooseUnitLimit(params, payment, settlement);
  const instructions = withUnitLimit(computeUnitLimit);

  return {
    ...common,
    executionMode: 'direct-settle',
    kind: token === null ? 'pay-native' : 'pay-token',
    computeUnitLimit,
    wireSpecs: instructions.map(toWireSpec),
    instructions,
    wireBytesLength,
    createsDestinationAta: token !== null && facts.destinationAtaExists === false,
  };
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
    throw new Error('sendSolanaPayment requires either signAndSend or signer + rpc');
  }
  const message = composeTransactionMessage(
    { feePayer: signer, instructions },
    lifetime ?? (await readLifetime(rpc)),
  );
  const signed = await signTransactionMessageWithSigners(message);
  const signature = (await rpc.request({
    method: 'sendTransaction',
    params: [
      getBase64EncodedWireTransaction(signed),
      { encoding: 'base64', preflightCommitment: 'confirmed' },
    ],
  })) as string;
  return { signature, executionMode };
}

export interface SolanaReceiptTokenBalance {
  readonly accountIndex: number;
  readonly mint: string;
  readonly owner?: string;
  readonly uiTokenAmount: { readonly amount: string };
}

export function decodeSolanaPaymentReceipt(
  input: {
    readonly logs: readonly string[];
    readonly accountKeys?: readonly string[];
    readonly preBalances?: readonly number[];
    readonly postBalances?: readonly number[];
    readonly preTokenBalances?: readonly SolanaReceiptTokenBalance[];
    readonly postTokenBalances?: readonly SolanaReceiptTokenBalance[];
  },
  context: {
    readonly programId: string;
    readonly deposit?: string;
  },
): DecodedSolanaPaymentReceipt {
  const programBytes = decodeSolanaPubkeyRaw(context.programId);
  const parsed = parseSolanaLogLines(input.logs, context.programId);
  const settlements: DecodedSolanaReceiptSettlement[] = [];
  for (const entry of parsed) {
    const derivedDeposit = deriveSolanaDepositPda(
      programBytes,
      decodeSolanaPubkeyRaw(entry.destination),
      hexToBytes(entry.digestHex),
    ).address;
    if (context.deposit !== undefined && derivedDeposit !== context.deposit) continue;
    settlements.push(
      entry.kind === 'swept'
        ? {
            kind: 'swept' as const,
            deposit: derivedDeposit,
            destination: entry.destination,
            mint: entry.isNative ? null : entry.mint,
            merchantAmount: entry.merchantAmount,
            feeAmount: entry.fee,
            feeTo: entry.feeTo,
          }
        : {
            kind: 'deferred' as const,
            deposit: derivedDeposit,
            destination: entry.destination,
            mint: entry.isNative ? null : entry.mint,
            merchantAmount: entry.amountHeld,
            feeAmount: 0n,
            reason: entry.reason,
          },
    );
  }

  const gains = new Map<string, { readonly to: string; readonly mint: string | null; readonly amount: bigint }>();
  const addGain = (to: string, mint: string | null, delta: bigint): void => {
    if (delta === 0n) return;
    const key = `${to} ${mint ?? 'native'}`;
    gains.set(key, { to, mint, amount: (gains.get(key)?.amount ?? 0n) + delta });
  };

  if (input.accountKeys && input.preBalances && input.postBalances) {
    for (let i = 0; i < input.accountKeys.length; i++) {
      const key = input.accountKeys[i];
      if (key === undefined) continue;
      if (context.deposit !== undefined && key !== context.deposit) continue;
      const delta = BigInt(input.postBalances[i] ?? 0) - BigInt(input.preBalances[i] ?? 0);
      addGain(key, null, delta);
    }
  }

  if (input.preTokenBalances || input.postTokenBalances) {
    const pre = new Map<string, bigint>();
    for (const row of input.preTokenBalances ?? []) {
      if (row.owner === undefined) continue;
      if (context.deposit !== undefined && row.owner !== context.deposit) continue;
      const k = `${row.owner} ${row.mint}`;
      pre.set(k, (pre.get(k) ?? 0n) + BigInt(row.uiTokenAmount.amount));
    }
    const post = new Map<string, bigint>();
    for (const row of input.postTokenBalances ?? []) {
      if (row.owner === undefined) continue;
      if (context.deposit !== undefined && row.owner !== context.deposit) continue;
      const k = `${row.owner} ${row.mint}`;
      post.set(k, (post.get(k) ?? 0n) + BigInt(row.uiTokenAmount.amount));
    }
    const keys = new Set([...pre.keys(), ...post.keys()]);
    for (const k of keys) {
      const [owner = '', mint = ''] = k.split(' ');
      addGain(owner, mint, (post.get(k) ?? 0n) - (pre.get(k) ?? 0n));
    }
  }

  for (const s of settlements) {
    if (s.kind !== 'swept') continue;
    addGain(s.deposit, s.mint, s.merchantAmount + s.feeAmount);
  }

  const credits = [...gains.values()].filter(({ amount }) => amount > 0n);
  return { credits, settlements };
}
