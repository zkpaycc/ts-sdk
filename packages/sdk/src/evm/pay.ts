import { digest, type DecodedId, type VerifiedAnchor } from '@zkpay/core';
import { decodeMinimalUint, toPrefixedHex } from '@zkpay/core/bytes';
import {
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  parseEventLogs,
  zeroAddress,
  type Address,
  type EIP1193RequestFn,
  type Hex,
  type Log,
  type RpcLog,
  type WalletClient,
} from 'viem';
import { PaymentUnconfirmedError, WrongNetworkError } from '../errors.js';
import { ZKPAY_DEPOSIT_FACTORY_ABI } from './abi.js';
import { formatEip55Address } from './address.js';
import { deriveDeposit } from './deposit.js';

export type EvmAtomicCapability = 'supported' | 'ready' | 'unsupported';

export type EvmExecutionMode = 'direct-settle' | 'plain-transfer';

export interface EvmCallSpec {
  readonly to: Address;
  readonly data: Hex;
  readonly value: bigint;
}

export interface EvmPaymentPlan {
  readonly kind: 'direct-native' | 'eip5792-batch' | 'plain-transfer';
  readonly executionMode: EvmExecutionMode;
  readonly chainId: number;
  readonly factory: Address;
  readonly deposit: Address;
  readonly destination: Address;
  readonly digest: Hex;
  readonly asset: Address | null;
  readonly amount: bigint;
  readonly calls: readonly EvmCallSpec[];
  readonly fallback: EvmCallSpec;
}

export interface Eip1193Like {
  request(args: { readonly method: string; readonly params?: readonly unknown[] }): Promise<unknown>;
}

export interface PlanEvmPaymentParams {
  readonly id: DecodedId;
  readonly anchor: VerifiedAnchor;
  readonly amount: bigint;
  readonly atomicSupport?: EvmAtomicCapability;
  /** With native coin already in the deposit, `payNative` alone would leave it there. */
  readonly priorDepositBalance?: bigint;
}

export interface SendEvmPaymentOptions {
  readonly plan: EvmPaymentPlan;
  readonly from: Address;
  readonly provider?: Eip1193Like;
  readonly walletClient?: WalletClient;
  readonly pollIntervalMs?: number;
  readonly pollTimeoutMs?: number;
  readonly onSubmitted?: (() => void) | undefined;
}

export interface DecodedEvmReceiptTransfer {
  readonly to: Address;
  readonly asset: Address | null;
  readonly amount: bigint;
}

export interface DecodedEvmReceiptSettlement {
  readonly kind: 'swept' | 'deferred';
  readonly deposit: Address;
  readonly asset: Address | null;
  readonly merchantAmount: bigint;
  readonly feeAmount: bigint;
  readonly feeTo?: 'treasury' | 'destination';
}

export interface DecodedEvmPaymentReceipt {
  readonly transfers: readonly DecodedEvmReceiptTransfer[];
  readonly settlements: readonly DecodedEvmReceiptSettlement[];
}

const UNKNOWN_METHOD_CODES: readonly (number | undefined)[] = [4200, -32601];
/** From EIP-5792, EIP-1193 and JSON-RPC: the wallet can't send this batch, and has sent nothing. */
const BATCH_REFUSAL_CODES = [5700, 5710, 5740, 5750, 5760, ...UNKNOWN_METHOD_CODES];
const DEFAULT_POLL_INTERVAL_MS = 400;
const DEFAULT_POLL_TIMEOUT_MS = 60_000;
const EIP7708_SYSTEM = '0xfffffffffffffffffffffffffffffffffffffffe' as Address;

export async function detectEvmAtomicCapability(
  provider: Eip1193Like,
  account: Address,
  chainId: number,
): Promise<EvmAtomicCapability> {
  const chainHex = `0x${chainId.toString(16)}`;
  try {
    const raw = await provider.request({
      method: 'wallet_getCapabilities',
      params: [account, [chainHex]],
    });
    if (typeof raw !== 'object' || raw === null) return 'unsupported';
    const byChain = raw as Record<string, Record<string, { status?: unknown } | undefined> | undefined>;
    const entry = byChain[chainHex] ?? byChain[chainHex.toLowerCase()] ?? byChain[chainHex.toUpperCase()];
    const status = entry?.['atomic']?.status;
    if (status === 'supported' || status === 'ready') return status;
    return 'unsupported';
  } catch {
    return 'unsupported';
  }
}

export function planEvmPayment({
  id,
  anchor,
  amount,
  atomicSupport = 'unsupported',
  priorDepositBalance = 0n,
}: PlanEvmPaymentParams): EvmPaymentPlan {
  if (amount <= 0n) throw new RangeError('Payment amount must be positive');
  const factory = formatEip55Address(anchor.anchor);
  const deposit = formatEip55Address(deriveDeposit(id, anchor).raw);
  const destination = formatEip55Address(id.fields.destination);
  const idDigest = toPrefixedHex(digest(id.payload));
  const asset = id.terms.asset === undefined ? null : formatEip55Address(id.terms.asset);
  const transfer = transferCall(asset, deposit, amount);
  const payment = {
    chainId: Number(decodeMinimalUint(id.fields.networkRef)),
    factory,
    deposit,
    destination,
    digest: idDigest,
    asset,
    amount,
    fallback: transfer,
  };

  const isTooSmallForFee = amount <= 1n;
  if (!isTooSmallForFee && asset === null && priorDepositBalance === 0n) {
    const payNative: EvmCallSpec = {
      to: factory,
      data: encodeFunctionData({
        abi: ZKPAY_DEPOSIT_FACTORY_ABI,
        functionName: 'payNative',
        args: [destination, idDigest],
      }),
      value: amount,
    };
    return { ...payment, kind: 'direct-native', executionMode: 'direct-settle', calls: [payNative] };
  }
  if (isTooSmallForFee || atomicSupport === 'unsupported') {
    return {
      ...payment,
      kind: 'plain-transfer',
      executionMode: 'plain-transfer',
      calls: [transfer],
    };
  }
  const sweep: EvmCallSpec = {
    to: factory,
    data: encodeFunctionData({
      abi: ZKPAY_DEPOSIT_FACTORY_ABI,
      functionName: 'sweep',
      args: [destination, idDigest, [asset ?? zeroAddress]],
    }),
    value: 0n,
  };
  return {
    ...payment,
    kind: 'eip5792-batch',
    executionMode: 'direct-settle',
    calls: [transfer, sweep],
  };
}

function transferCall(asset: Address | null, to: Address, amount: bigint): EvmCallSpec {
  if (asset === null) return { to, data: '0x', value: amount };
  const data = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'transfer',
    args: [to, amount],
  });
  return { to: asset, data, value: 0n };
}

function errorCodeOf(err: unknown): number | undefined {
  let current: unknown = err;
  for (let depth = 0; depth <= 3 && typeof current === 'object' && current !== null; depth += 1) {
    const record = current as { readonly code?: unknown; readonly cause?: unknown };
    if (typeof record.code === 'number') return record.code;
    current = record.cause;
  }
  return undefined;
}

function toHexQuantity(value: bigint | number): Hex {
  return `0x${value.toString(16)}`;
}

interface PayerWallet {
  readonly request: Eip1193Like['request'];
  readonly send: (call: EvmCallSpec) => Promise<Hex>;
}

function openWallet(
  from: Address,
  { provider, walletClient }: Pick<SendEvmPaymentOptions, 'provider' | 'walletClient'>,
): PayerWallet {
  if (walletClient !== undefined) {
    const { account, chain = null } = walletClient;
    const request = walletClient.request as EIP1193RequestFn;
    const isOwnAccount = account !== undefined && isAddressEqual(account.address, from);
    return {
      // viem repeats a request that failed, and every `wallet_sendCalls` is another batch.
      request: (args) => request(args, { retryCount: 0 }),
      send: (call) =>
        walletClient.sendTransaction({ account: isOwnAccount ? account : from, chain, ...call }),
    };
  }
  if (provider !== undefined) {
    return {
      request: (args) => provider.request(args),
      send: (call) => sendTransaction(provider, from, call),
    };
  }
  throw new Error('sendEvmPayment requires either an EIP-1193 provider or a viem walletClient');
}

async function sendTransaction(
  provider: Eip1193Like,
  from: Address,
  { to, data, value }: EvmCallSpec,
): Promise<Hex> {
  const transaction = { from, to, data, ...(value > 0n ? { value: toHexQuantity(value) } : {}) };
  const hash = await provider.request({ method: 'eth_sendTransaction', params: [transaction] });
  if (typeof hash !== 'string' || !hash.startsWith('0x')) {
    throw new Error('Wallet did not return a transaction hash');
  }
  return hash as Hex;
}

/** `undefined` means that the wallet refused the batch, so a single transaction can't pay twice. */
async function submitBatch(
  wallet: PayerWallet,
  { chainId, calls }: EvmPaymentPlan,
  from: Address,
): Promise<string | undefined> {
  const batch = {
    version: '2.0.0',
    chainId: toHexQuantity(chainId),
    from,
    atomicRequired: true,
    calls: calls.map(({ to, data, value }) => ({
      to,
      data,
      ...(value > 0n ? { value: toHexQuantity(value) } : {}),
    })),
  };
  let response: unknown;
  try {
    response = await wallet.request({ method: 'wallet_sendCalls', params: [batch] });
  } catch (err: unknown) {
    if (BATCH_REFUSAL_CODES.includes(errorCodeOf(err))) return undefined;
    throw err;
  }
  const batchId =
    typeof response === 'string' ? response : (response as { readonly id?: string } | null)?.id;
  if (typeof batchId !== 'string') throw new PaymentUnconfirmedError(undefined);
  return batchId;
}

interface CallsStatus {
  readonly status?: number;
  readonly receipts?: readonly { readonly status?: Hex; readonly transactionHash?: Hex }[];
}

interface CallsStatusAnswer {
  readonly answer?: CallsStatus | null | undefined;
  readonly error?: unknown;
}

/** The answer is `undefined` when the wallet stays silent. */
async function askCallsStatus(
  wallet: PayerWallet,
  batchId: string,
  timeoutMs: number,
): Promise<CallsStatusAnswer> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<undefined>((resolve) => {
    timer = setTimeout(resolve, timeoutMs, undefined);
  });
  try {
    const request = wallet.request({ method: 'wallet_getCallsStatus', params: [batchId] });
    return { answer: (await Promise.race([request, silence])) as CallsStatusAnswer['answer'] };
  } catch (error: unknown) {
    return { error };
  } finally {
    clearTimeout(timer);
  }
}

/** `undefined` while the batch is in no block. */
function readBatchHash(answer: CallsStatusAnswer['answer'], batchId: string): Hex | undefined {
  const { status = 0, receipts = [] } = answer ?? {};
  const [receipt] = receipts;
  const isPartlyReverted = status >= 600;
  if (isPartlyReverted) throw new PaymentUnconfirmedError(batchId);
  if (status >= 400 || receipt?.status === '0x0') {
    throw new Error(`Batched wallet call failed with status ${String(status)}`);
  }
  const hash = receipt?.transactionHash;
  return typeof hash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(hash) ? hash : undefined;
}

async function waitForBatch(
  wallet: PayerWallet,
  batchId: string,
  { pollIntervalMs, pollTimeoutMs }: { readonly pollIntervalMs: number; readonly pollTimeoutMs: number },
): Promise<Hex> {
  const deadline = Date.now() + pollTimeoutMs;
  let cause: unknown;
  do {
    const { answer, error } = await askCallsStatus(wallet, batchId, deadline - Date.now());
    const hash = readBatchHash(answer, batchId);
    if (hash !== undefined) return hash;
    cause = error;
    if (UNKNOWN_METHOD_CODES.includes(errorCodeOf(error))) break;
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  } while (Date.now() < deadline);
  throw new PaymentUnconfirmedError(batchId, { cause });
}

async function assertOnNetwork(wallet: PayerWallet, chainId: number): Promise<void> {
  const walletChainId = Number(await wallet.request({ method: 'eth_chainId' }));
  if (walletChainId === chainId) return;
  const [expected, actual] = [`eip155:${String(chainId)}`, `eip155:${String(walletChainId)}`];
  throw new WrongNetworkError('The wallet', expected, actual);
}

export async function sendEvmPayment({
  plan,
  from,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  pollTimeoutMs = DEFAULT_POLL_TIMEOUT_MS,
  onSubmitted,
  ...client
}: SendEvmPaymentOptions): Promise<{ readonly hash: Hex; readonly kind: EvmPaymentPlan['kind'] }> {
  const wallet = openWallet(from, client);
  const sendSingle = async (call: EvmCallSpec): Promise<Hex> => {
    await assertOnNetwork(wallet, plan.chainId);
    return wallet.send(call);
  };

  if (plan.kind !== 'eip5792-batch') {
    const [call] = plan.calls;
    if (call === undefined) throw new Error('Payment plan has no calls');
    return { hash: await sendSingle(call), kind: plan.kind };
  }
  const batchId = await submitBatch(wallet, plan, from);
  if (batchId === undefined) {
    return { hash: await sendSingle(plan.fallback), kind: 'plain-transfer' };
  }
  onSubmitted?.();
  const hash = await waitForBatch(wallet, batchId, { pollIntervalMs, pollTimeoutMs });
  return { hash, kind: 'eip5792-batch' };
}

export function decodeEvmPaymentReceipt(
  logs: readonly (Log | RpcLog)[],
  context: {
    readonly factory: Address;
    readonly deposit?: Address;
    readonly digest?: Hex;
  },
): DecodedEvmPaymentReceipt {
  const transfers: DecodedEvmReceiptTransfer[] = [];
  const settlements: DecodedEvmReceiptSettlement[] = [];

  for (const log of parseEventLogs({
    abi: erc20Abi,
    eventName: 'Transfer',
    logs: [...logs],
  })) {
    if (log.args.value === 0n) continue;
    if (context.deposit !== undefined && !isAddressEqual(log.args.to, context.deposit)) continue;
    const isNative = isAddressEqual(log.address, EIP7708_SYSTEM);
    transfers.push({
      to: log.args.to,
      asset: isNative ? null : log.address,
      amount: log.args.value,
    });
  }

  for (const log of parseEventLogs({
    abi: ZKPAY_DEPOSIT_FACTORY_ABI,
    eventName: ['Received', 'Swept', 'PayoutDeferred'],
    logs: [...logs],
  })) {
    if (!isAddressEqual(log.address, context.factory)) continue;
    if (context.deposit !== undefined && !isAddressEqual(log.args.deposit, context.deposit)) {
      continue;
    }
    const asset = isAddressEqual(log.args.asset, zeroAddress) ? null : log.args.asset;
    if (log.eventName === 'Received') {
      transfers.push({
        to: log.args.deposit,
        asset,
        amount: log.args.amount,
      });
      continue;
    }
    if (log.eventName === 'PayoutDeferred') {
      settlements.push({
        kind: 'deferred',
        deposit: log.args.deposit,
        asset,
        merchantAmount: log.args.amount,
        feeAmount: 0n,
      });
      continue;
    }
    if (
      context.digest !== undefined &&
      log.args.digest.toLowerCase() !== context.digest.toLowerCase()
    ) {
      continue;
    }
    settlements.push({
      kind: 'swept',
      deposit: log.args.deposit,
      asset,
      merchantAmount: log.args.amount,
      feeAmount: log.args.fee,
      feeTo: log.args.feeToTreasury ? 'treasury' : 'destination',
    });
  }

  return { transfers, settlements };
}
