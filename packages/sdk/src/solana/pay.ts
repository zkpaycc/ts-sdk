import {
  AccountRole,
  address,
  compileTransaction,
  createNoopSigner,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  signTransactionMessageWithSigners,
  type AccountMeta,
  type Address,
  type Blockhash,
  type Instruction,
  type TransactionSigner,
} from '@solana/kit';
import { digest, type DecodedId, type VerifiedAnchor } from '@zkpay/core';
import { hexToBytes } from '@zkpay/core/bytes';
import { base64 } from '@scure/base';
import { decodeSolanaPubkeyRaw, formatSolanaAddress } from './address.js';
import { decodeSolanaAssetTerm } from './asset-term.js';
import { deriveDeposit } from './deposit.js';
import {
  getPayNativeInstruction,
  getPayTokenInstruction,
  getSweepNativeInstruction,
  getSweepTokenInstruction,
} from './generated/instructions/index.js';
import { parseSolanaLogLines } from './logs.js';
import { deriveSolanaAta, deriveSolanaDepositPda } from './pda.js';
import { ASSOCIATED_TOKEN_PROGRAM_ID, SYSTEM_PROGRAM_ID, TOKEN_PROGRAM_ID } from './programs.js';
import { computeFreshDestinationMinimum } from './rent.js';
import { SOLANA_1_SCHEME } from './schemes/solana-1.gen.js';
import type { SolanaHookExtraAccount } from './sweep-instructions.js';
import { toTransactionMessage, type SolanaTransactionLifetime } from './transaction.js';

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
  readonly wireBytesLength: number | null;
  readonly createsDestinationAta: boolean;
}

export interface SolanaRpcLike {
  request(args: { readonly method: string; readonly params?: readonly unknown[] }): Promise<unknown>;
}

export interface PrepareSolanaPaymentParams {
  readonly id: DecodedId;
  readonly anchor: VerifiedAnchor;
  readonly payer: string;
  readonly payerSigner?: TransactionSigner;
  readonly amount: bigint;
  readonly rpc?: SolanaRpcLike;
  readonly payerTokenAccount?: string;
  readonly mintDecimals?: number;
  readonly hookExtras?: readonly SolanaHookExtraAccount[];
  readonly computeUnitLimit?: number;
  readonly computeUnitPriceMicroLamports?: bigint;
  readonly priorDepositBalance?: bigint;
  readonly priorDepositTokenAccount?: string;
  readonly destinationExists?: boolean;
  readonly destinationAtaExists?: boolean;
  readonly rentMinimumEmpty?: bigint;
  readonly blockhash?: string;
  readonly lastValidBlockHeight?: bigint;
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

const COMPUTE_BUDGET_PROGRAM_ID = 'ComputeBudget111111111111111111111111111111' as Address;
const MAX_HOOK_EXTRAS = 20;
const MAX_WIRE_BYTES = 1232;
const DEFAULT_NATIVE_CU = 40_000;
const DEFAULT_TOKEN_CU = 120_000;
const DEFAULT_HOOK_CU = 350_000;
const CU_HEADROOM_NUMERATOR = 120;
const CU_HEADROOM_DENOMINATOR = 100;
const TREASURY = decodeSolanaPubkeyRaw(SOLANA_1_SCHEME.treasury);
const ANY_LIFETIME: SolanaTransactionLifetime = {
  blockhash: SYSTEM_PROGRAM_ID as string as Blockhash,
  lastValidBlockHeight: 0n,
};

function toAddress(bytes: Uint8Array): Address {
  return address(formatSolanaAddress(bytes));
}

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

function toWireSpec(ix: Instruction): SolanaInstructionSpec {
  return {
    programAddress: String(ix.programAddress),
    accounts: (ix.accounts ?? []).map((acc) => ({
      address: String(acc.address),
      role: acc.role,
    })),
    data: ix.data === undefined ? new Uint8Array() : new Uint8Array(ix.data),
  };
}

function setComputeUnitLimitInstruction(units: number): Instruction {
  const data = new Uint8Array(5);
  data[0] = 2;
  new DataView(data.buffer).setUint32(1, units, true);
  return { programAddress: COMPUTE_BUDGET_PROGRAM_ID, accounts: [], data };
}

function setComputeUnitPriceInstruction(microLamports: bigint): Instruction {
  const data = new Uint8Array(9);
  data[0] = 3;
  new DataView(data.buffer).setBigUint64(1, microLamports, true);
  return { programAddress: COMPUTE_BUDGET_PROGRAM_ID, accounts: [], data };
}

function systemTransferInstruction(from: Address, to: Address, lamports: bigint): Instruction {
  const data = new Uint8Array(12);
  const view = new DataView(data.buffer);
  view.setUint32(0, 2, true);
  view.setBigUint64(4, lamports, true);
  return {
    programAddress: address(SYSTEM_PROGRAM_ID),
    accounts: [
      { address: from, role: AccountRole.WRITABLE_SIGNER },
      { address: to, role: AccountRole.WRITABLE },
    ],
    data,
  };
}

function createAtaIdempotentInstruction(
  payer: Address,
  ata: Address,
  owner: Address,
  mint: Address,
  tokenProgram: Address,
): Instruction {
  return {
    programAddress: address(ASSOCIATED_TOKEN_PROGRAM_ID),
    accounts: [
      { address: payer, role: AccountRole.WRITABLE_SIGNER },
      { address: ata, role: AccountRole.WRITABLE },
      { address: owner, role: AccountRole.READONLY },
      { address: mint, role: AccountRole.READONLY },
      { address: address(SYSTEM_PROGRAM_ID), role: AccountRole.READONLY },
      { address: tokenProgram, role: AccountRole.READONLY },
    ],
    data: new Uint8Array([1]),
  };
}

function tokenTransferCheckedInstruction(
  tokenProgram: Address,
  source: Address,
  mint: Address,
  destination: Address,
  authority: Address,
  amount: bigint,
  decimals: number,
  hookExtras: readonly SolanaHookExtraAccount[],
): Instruction {
  const data = new Uint8Array(10);
  const view = new DataView(data.buffer);
  data[0] = 12;
  view.setBigUint64(1, amount, true);
  data[9] = decimals;
  return {
    programAddress: tokenProgram,
    accounts: [
      { address: source, role: AccountRole.WRITABLE },
      { address: mint, role: AccountRole.READONLY },
      { address: destination, role: AccountRole.WRITABLE },
      { address: authority, role: AccountRole.READONLY_SIGNER },
      ...toHookAccounts(hookExtras),
    ],
    data,
  };
}

interface RpcAccountEntry {
  readonly lamports: number;
  readonly data: readonly [string, string] | string;
  readonly owner: string;
}

function decodeAccountData(entry: RpcAccountEntry): Uint8Array {
  const raw = typeof entry.data === 'string' ? entry.data : entry.data[0];
  return base64.decode(raw);
}

const MAX_SIMULATION_CU = 1_400_000;

function measureWireBytes(feePayer: TransactionSigner, instructions: readonly Instruction[]): number {
  const message = toTransactionMessage(
    {
      family: 'solana',
      payload: {
        programAddress: address(SYSTEM_PROGRAM_ID),
        feePayer,
        digest: new Uint8Array(32),
        instructions,
      },
      summary: { deposit: '', destination: '', assets: [] },
    },
    ANY_LIFETIME,
  );
  const compiled = compileTransaction(message);
  return getBase64Encoder().encode(getBase64EncodedWireTransaction(compiled)).length;
}

async function simulateUnits(
  rpc: SolanaRpcLike,
  feePayer: TransactionSigner,
  instructions: readonly Instruction[],
  lifetime: SolanaTransactionLifetime,
): Promise<number | null> {
  const compiled = compileTransaction(
    toTransactionMessage(
      {
        family: 'solana',
        payload: {
          programAddress: address(SYSTEM_PROGRAM_ID),
          feePayer,
          digest: new Uint8Array(32),
          instructions: [setComputeUnitLimitInstruction(MAX_SIMULATION_CU), ...instructions],
        },
        summary: { deposit: '', destination: '', assets: [] },
      },
      lifetime,
    ),
  );
  const wire = getBase64EncodedWireTransaction(compiled);
  const result = (await rpc.request({
    method: 'simulateTransaction',
    params: [
      wire,
      {
        commitment: 'confirmed',
        encoding: 'base64',
        sigVerify: false,
        replaceRecentBlockhash: true,
      },
    ],
  })) as { readonly value?: { readonly err?: unknown; readonly unitsConsumed?: number } };
  if (result.value?.err != null || typeof result.value?.unitsConsumed !== 'number') {
    return null;
  }
  return Math.ceil((result.value.unitsConsumed * CU_HEADROOM_NUMERATOR) / CU_HEADROOM_DENOMINATOR);
}

function safeMeasureWireBytes(
  feePayer: TransactionSigner,
  instructions: readonly Instruction[],
): number | null {
  try {
    return measureWireBytes(feePayer, instructions);
  } catch {
    try {
      const compiled = compileTransaction(
        toTransactionMessage(
          {
            family: 'solana',
            payload: {
              programAddress: address(SYSTEM_PROGRAM_ID),
              feePayer,
              digest: new Uint8Array(32),
              instructions,
            },
            summary: { deposit: '', destination: '', assets: [] },
          },
          ANY_LIFETIME,
        ),
      );
      return getBase64Encoder().encode(getBase64EncodedWireTransaction(compiled)).length;
    } catch {
      return null;
    }
  }
}

export async function prepareSolanaPayment(
  params: PrepareSolanaPaymentParams,
): Promise<SolanaPaymentPlan> {
  if (params.amount <= 0n) throw new RangeError('Payment amount must be positive');
  const { id, anchor, amount, rpc, hookExtras = [] } = params;
  const programAddr = toAddress(anchor.anchor);
  const payerAddr = address(params.payer);
  const payerSigner =
    params.payerSigner === undefined ? createNoopSigner(payerAddr) : params.payerSigner;
  const { address: depositAddress, raw: depositBytes } = deriveDeposit(id, anchor);
  const destinationBytes = id.fields.destination;
  const destinationAddress = formatSolanaAddress(destinationBytes);
  const idDigest = digest(id.payload);
  const assetRaw = id.terms.asset ?? null;

  const isToken = assetRaw !== null;
  const decodedAsset = assetRaw === null ? null : decodeSolanaAssetTerm(assetRaw);
  const mint = decodedAsset?.mint ?? null;
  const tokenProgramId = decodedAsset?.tokenProgramId ?? null;
  if (hookExtras.length > 0 && tokenProgramId === TOKEN_PROGRAM_ID) {
    throw new RangeError('Only a Token-2022 mint can have a transfer hook');
  }

  let destinationExists = params.destinationExists;
  let destinationAtaExists = params.destinationAtaExists;
  let priorDepositBalance = params.priorDepositBalance ?? 0n;
  let mintDecimals = params.mintDecimals;
  let rentMinimumEmpty = params.rentMinimumEmpty;

  const tokenAccounts =
    decodedAsset === null
      ? null
      : {
          asset: decodedAsset,
          depositAta: deriveSolanaAta(
            depositBytes,
            decodedAsset.tokenProgramBytes,
            decodedAsset.mintBytes,
          ).address,
          destinationAta: deriveSolanaAta(
            destinationBytes,
            decodedAsset.tokenProgramBytes,
            decodedAsset.mintBytes,
          ).address,
          treasuryAta: deriveSolanaAta(
            TREASURY,
            decodedAsset.tokenProgramBytes,
            decodedAsset.mintBytes,
          ).address,
          payerAta:
            params.payerTokenAccount ??
            deriveSolanaAta(
              decodeSolanaPubkeyRaw(params.payer),
              decodedAsset.tokenProgramBytes,
              decodedAsset.mintBytes,
            ).address,
        };

  if (rpc !== undefined) {
    const queryKeys: string[] = [destinationAddress, depositAddress];
    if (tokenAccounts !== null) {
      queryKeys.push(
        tokenAccounts.asset.mint,
        tokenAccounts.destinationAta,
        tokenAccounts.depositAta,
      );
    }
    const [accountsResp, rentResp] = await Promise.all([
      rpc.request({
        method: 'getMultipleAccounts',
        params: [queryKeys, { encoding: 'base64', commitment: 'confirmed' }],
      }) as Promise<{ readonly value?: readonly (RpcAccountEntry | null)[] }>,
      rentMinimumEmpty === undefined && !isToken
        ? (rpc.request({
            method: 'getMinimumBalanceForRentExemption',
            params: [0],
          }) as Promise<number>)
        : Promise.resolve(null),
    ]);
    const list = accountsResp.value ?? [];
    if (destinationExists === undefined) {
      destinationExists = list[0] !== null && list[0] !== undefined;
    }
    if (!isToken && params.priorDepositBalance === undefined && list[1]) {
      priorDepositBalance = BigInt(list[1].lamports);
    }
    if (decodedAsset !== null) {
      if (mintDecimals === undefined && list[2]) {
        const mintBytes = decodeAccountData(list[2]);
        if (mintBytes.length > 44) mintDecimals = mintBytes[44];
      }
      if (destinationAtaExists === undefined) {
        destinationAtaExists = list[3] !== null && list[3] !== undefined;
      }
      if (params.priorDepositBalance === undefined && list[4]) {
        const ataBytes = decodeAccountData(list[4]);
        if (ataBytes.length >= 72) {
          priorDepositBalance = new DataView(
            ataBytes.buffer,
            ataBytes.byteOffset,
            ataBytes.byteLength,
          ).getBigUint64(64, true);
        }
      }
    }
    if (typeof rentResp === 'number') {
      rentMinimumEmpty = BigInt(rentResp);
    }
  }

  const fallbackInstructions: Instruction[] = [];
  if (tokenAccounts === null) {
    fallbackInstructions.push(
      systemTransferInstruction(payerAddr, address(depositAddress), amount),
    );
  } else {
    const tokenProgAddr = address(tokenAccounts.asset.tokenProgramId);
    const mintAddr = address(tokenAccounts.asset.mint);
    const depAtaAddr = address(tokenAccounts.depositAta);
    const payerAtaAddr = address(tokenAccounts.payerAta);
    fallbackInstructions.push(
      createAtaIdempotentInstruction(
        payerAddr,
        depAtaAddr,
        address(depositAddress),
        mintAddr,
        tokenProgAddr,
      ),
      tokenTransferCheckedInstruction(
        tokenProgAddr,
        payerAtaAddr,
        mintAddr,
        depAtaAddr,
        payerAddr,
        amount,
        mintDecimals ?? 6,
        hookExtras,
      ),
    );
  }
  const fallbackWireSpecs = fallbackInstructions.map(toWireSpec);

  const minNative =
    !isToken && destinationExists === false && rentMinimumEmpty !== undefined
      ? computeFreshDestinationMinimum(rentMinimumEmpty)
      : 2n;
  const forcePlain = amount <= 1n || (!isToken && destinationExists === false && amount < minNative);

  if (forcePlain) {
    return {
      executionMode: 'plain-transfer',
      kind: 'plain-transfer',
      programAddress: String(programAddr),
      deposit: depositAddress,
      destination: destinationAddress,
      mint,
      tokenProgramId,
      amount,
      computeUnitLimit: null,
      wireSpecs: fallbackWireSpecs,
      instructions: fallbackInstructions,
      fallbackWireSpecs,
      wireBytesLength: safeMeasureWireBytes(payerSigner, fallbackInstructions),
      createsDestinationAta: false,
    };
  }

  const coreInstructions: Instruction[] = [];
  if (tokenAccounts === null) {
    if (priorDepositBalance > 1n) {
      coreInstructions.push(
        getSweepNativeInstruction(
          {
            deposit: address(depositAddress),
            destination: address(destinationAddress),
            treasury: toAddress(TREASURY),
            systemProgram: address(SYSTEM_PROGRAM_ID),
            digest: idDigest,
          },
          { programAddress: programAddr },
        ),
      );
    }
    coreInstructions.push(
      getPayNativeInstruction(
        {
          payer: payerSigner,
          deposit: address(depositAddress),
          destination: address(destinationAddress),
          treasury: toAddress(TREASURY),
          systemProgram: address(SYSTEM_PROGRAM_ID),
          digest: idDigest,
          amount,
        },
        { programAddress: programAddr },
      ),
    );
  } else {
    if (priorDepositBalance > 1n) {
      const priorAccount = params.priorDepositTokenAccount ?? tokenAccounts.depositAta;
      const flush = getSweepTokenInstruction(
        {
          sweeper: payerSigner,
          deposit: address(depositAddress),
          depositTokenAccount: address(priorAccount),
          mint: address(tokenAccounts.asset.mint),
          destination: address(destinationAddress),
          destinationAta: address(tokenAccounts.destinationAta),
          treasuryAta: address(tokenAccounts.treasuryAta),
          tokenProgram: address(tokenAccounts.asset.tokenProgramId),
          associatedTokenProgram: address(ASSOCIATED_TOKEN_PROGRAM_ID),
          systemProgram: address(SYSTEM_PROGRAM_ID),
          digest: idDigest,
        },
        { programAddress: programAddr },
      );
      coreInstructions.push({
        ...flush,
        accounts: [...flush.accounts, ...toHookAccounts(hookExtras)],
      });
    }
    const payIx = getPayTokenInstruction(
      {
        payer: payerSigner,
        deposit: address(depositAddress),
        payerTokenAccount: address(tokenAccounts.payerAta),
        mint: address(tokenAccounts.asset.mint),
        destination: address(destinationAddress),
        destinationAta: address(tokenAccounts.destinationAta),
        treasuryAta: address(tokenAccounts.treasuryAta),
        tokenProgram: address(tokenAccounts.asset.tokenProgramId),
        associatedTokenProgram: address(ASSOCIATED_TOKEN_PROGRAM_ID),
        systemProgram: address(SYSTEM_PROGRAM_ID),
        digest: idDigest,
        amount,
      },
      { programAddress: programAddr },
    );
    coreInstructions.push({
      ...payIx,
      accounts: [...payIx.accounts, ...toHookAccounts(hookExtras)],
    });
  }

  let cuLimit =
    params.computeUnitLimit ??
    (decodedAsset === null
      ? DEFAULT_NATIVE_CU
      : hookExtras.length > 0
        ? DEFAULT_HOOK_CU
        : DEFAULT_TOKEN_CU);
  if (
    params.computeUnitLimit === undefined &&
    params.simulate !== false &&
    rpc !== undefined
  ) {
    const lifetime: SolanaTransactionLifetime =
      params.blockhash === undefined
        ? ANY_LIFETIME
        : {
            blockhash: params.blockhash as Blockhash,
            lastValidBlockHeight: params.lastValidBlockHeight ?? 0n,
          };
    const simulated = await simulateUnits(rpc, payerSigner, coreInstructions, lifetime);
    if (simulated !== null) cuLimit = simulated;
  }

  const budgetInstructions: Instruction[] = [setComputeUnitLimitInstruction(cuLimit)];
  if (params.computeUnitPriceMicroLamports !== undefined) {
    budgetInstructions.push(
      setComputeUnitPriceInstruction(params.computeUnitPriceMicroLamports),
    );
  }
  const instructions = [...budgetInstructions, ...coreInstructions];
  const wireBytesLength = safeMeasureWireBytes(payerSigner, instructions);

  if (wireBytesLength !== null && wireBytesLength > MAX_WIRE_BYTES) {
    return {
      executionMode: 'plain-transfer',
      kind: 'plain-transfer',
      programAddress: String(programAddr),
      deposit: depositAddress,
      destination: destinationAddress,
      mint,
      tokenProgramId,
      amount,
      computeUnitLimit: null,
      wireSpecs: fallbackWireSpecs,
      instructions: fallbackInstructions,
      fallbackWireSpecs,
      wireBytesLength: safeMeasureWireBytes(payerSigner, fallbackInstructions),
      createsDestinationAta: false,
    };
  }

  return {
    executionMode: 'direct-settle',
    kind: decodedAsset === null ? 'pay-native' : 'pay-token',
    programAddress: String(programAddr),
    deposit: depositAddress,
    destination: destinationAddress,
    mint,
    tokenProgramId,
    amount,
    computeUnitLimit: cuLimit,
    wireSpecs: instructions.map(toWireSpec),
    instructions,
    fallbackWireSpecs,
    wireBytesLength,
    createsDestinationAta: decodedAsset !== null && destinationAtaExists === false,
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
  if (signAndSend !== undefined) {
    const signature = await signAndSend(plan);
    return { signature, executionMode: plan.executionMode };
  }
  if (signer === undefined || rpc === undefined) {
    throw new Error('sendSolanaPayment requires either signAndSend or signer + rpc');
  }
  const resolvedLifetime: SolanaTransactionLifetime =
    lifetime ??
    (await (async () => {
      const raw = (await rpc.request({
        method: 'getLatestBlockhash',
        params: [{ commitment: 'confirmed' }],
      })) as { readonly value: { readonly blockhash: Blockhash; readonly lastValidBlockHeight: number | string | bigint } };
      return {
        blockhash: raw.value.blockhash,
        lastValidBlockHeight: BigInt(raw.value.lastValidBlockHeight),
      };
    })());
  const message = toTransactionMessage(
    {
      family: 'solana',
      payload: {
        programAddress: address(plan.programAddress),
        feePayer: signer,
        digest: new Uint8Array(32),
        instructions: plan.instructions,
      },
      summary: { deposit: plan.deposit, destination: plan.destination, assets: [] },
    },
    resolvedLifetime,
  );
  const signed = await signTransactionMessageWithSigners(message);
  const wire = getBase64EncodedWireTransaction(signed);
  const signature = (await rpc.request({
    method: 'sendTransaction',
    params: [wire, { encoding: 'base64', preflightCommitment: 'confirmed' }],
  })) as string;
  return { signature, executionMode: plan.executionMode };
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
