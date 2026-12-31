import { digest, type DecodedId, type VerifiedAnchor } from '@zkpay/core';
import { decodeMinimalUint, toPrefixedHex } from '@zkpay/core/bytes';
import {
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  isHash,
  parseEventLogs,
  zeroAddress,
  type Address,
  type EIP1193RequestFn,
  type Hex,
  type Log,
  type RpcLog,
  type WalletClient,
} from 'viem';
import {
  PaymentFailedError,
  PaymentUnconfirmedError,
  SdkConfigError,
  TransportError,
  WrongNetworkError,
} from '../errors.js';
import { ZKPAY_DEPOSIT_FACTORY_ABI } from './abi.js';
import { formatEip55Address } from './address.js';
import { deriveDeposit } from './deposit.js';
import { EIP7708_SYSTEM_ADDRESS } from './system-address.js';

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
  /** Not used when there is a `walletClient`. */
  readonly provider?: Eip1193Like;
  readonly walletClient?: WalletClient;
  readonly pollIntervalMs?: number;
  /** How long to ask what became of a batch. The default is a minute. */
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

const UNKNOWN_METHOD_CODES: readonly (number | undefined)[] = [4200, -32601, -32004];
/** From EIP-5792, EIP-1193 and JSON-RPC: the wallet can't send this batch, and has sent nothing. */
const BATCH_REFUSAL_CODES = [5700, 5710, 5740, 5750, 5760, ...UNKNOWN_METHOD_CODES];
const DEFAULT_POLL_INTERVAL_MS = 400;
const DEFAULT_POLL_TIMEOUT_MS = 60_000;
/** How long a wallet may take for a question that needs no payer. An answer from a phone can get lost. */
const ANSWER_MS = 10_000;
/** viem gives this code to an error without one, and keeps the wallet's own error in `cause`. */
const VIEM_UNKNOWN_CODE = -1;
/** EIP-5792 lists under this id what a wallet can do on every chain. */
const ALL_CHAINS = 0;

/** `undefined` when the wallet stays silent. */
async function answerInTime(answer: Promise<unknown>): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<undefined>((resolve) => {
    timer = setTimeout(resolve, ANSWER_MS, undefined);
  });
  try {
    return await Promise.race([answer, silence]);
  } finally {
    clearTimeout(timer);
  }
}

interface WalletCapabilities {
  readonly atomic?: { readonly status?: unknown };
}

function atomicOn(
  byChain: Readonly<Record<string, WalletCapabilities>>,
  chainId: number,
): WalletCapabilities['atomic'] {
  return Object.entries(byChain).find(([chain]) => Number(chain) === chainId)?.[1].atomic;
}

export async function detectEvmAtomicCapability(
  provider: Eip1193Like,
  account: Address,
  chainId: number,
): Promise<EvmAtomicCapability> {
  const chainHex = `0x${chainId.toString(16)}`;
  try {
    const question = { method: 'wallet_getCapabilities', params: [account, [chainHex]] };
    const raw = await answerInTime(provider.request(question));
    if (typeof raw !== 'object' || raw === null) return 'unsupported';
    const byChain = raw as Readonly<Record<string, WalletCapabilities>>;
    const status = (atomicOn(byChain, chainId) ?? atomicOn(byChain, ALL_CHAINS))?.status;
    return status === 'supported' || status === 'ready' ? status : 'unsupported';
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
    const { code, cause } = current as { readonly code?: unknown; readonly cause?: unknown };
    if (typeof code === 'number' && code !== VIEM_UNKNOWN_CODE) return code;
    current = cause;
  }
  return undefined;
}

function toHexQuantity(value: bigint | number): Hex {
  return `0x${value.toString(16)}`;
}

function toRpcCall({ to, data, value }: EvmCallSpec) {
  return { to, data, ...(value > 0n ? { value: toHexQuantity(value) } : {}) };
}

type WalletRequest = Eip1193Like['request'];

interface PayerWallet {
  /** For questions. viem repeats them after an error. */
  readonly ask: WalletRequest;
  /** For what the payer has to sign. Nothing repeats it, because that could pay twice. */
  readonly submit: WalletRequest;
  /** For a viem client that has the key of the payer. */
  readonly signAndSend?: (call: EvmCallSpec) => Promise<Hex>;
}

function openWallet(
  from: Address,
  { provider, walletClient }: Pick<SendEvmPaymentOptions, 'provider' | 'walletClient'>,
): PayerWallet {
  if (walletClient !== undefined) {
    const { account, transport } = walletClient;
    const request = walletClient.request as EIP1193RequestFn;
    const wallet: PayerWallet = {
      ask: (args) => request(args),
      submit: (args) => request(args, { retryCount: 0 }),
    };
    const hasKey = account?.type === 'local' && isAddressEqual(account.address, from);
    if (hasKey) {
      return {
        ...wallet,
        signAndSend: (call) => walletClient.sendTransaction({ account, chain: null, ...call }),
      };
    }
    if (transport.type === 'fallback') {
      throw new SdkConfigError(
        'sendEvmPayment needs a walletClient whose only transport is the wallet. After an error, viem hands a payment on to the next one, and that could pay twice',
      );
    }
    return wallet;
  }
  if (provider !== undefined) {
    const request: WalletRequest = (args) => provider.request(args);
    return { ask: request, submit: request };
  }
  throw new SdkConfigError('sendEvmPayment needs a provider or a walletClient');
}

async function sendSingle(
  wallet: PayerWallet,
  call: EvmCallSpec,
  { from, chainId }: { readonly from: Address; readonly chainId: number },
): Promise<Hex> {
  await assertOnNetwork(wallet, chainId);
  if (wallet.signAndSend !== undefined) return wallet.signAndSend(call);
  const transaction = { chainId: toHexQuantity(chainId), from, ...toRpcCall(call) };
  const hash = await wallet.submit({ method: 'eth_sendTransaction', params: [transaction] });
  if (typeof hash === 'string' && isHash(hash)) return hash;
  throw new PaymentUnconfirmedError(undefined);
}

async function assertOnNetwork(wallet: PayerWallet, chainId: number): Promise<void> {
  const answer = await answerInTime(wallet.ask({ method: 'eth_chainId' }));
  if (answer === undefined) throw new TransportError('The wallet does not say which network it is on');
  const walletChainId = Number(answer);
  if (walletChainId === chainId) return;
  const [expected, actual] = [`eip155:${String(chainId)}`, `eip155:${String(walletChainId)}`];
  throw new WrongNetworkError('The wallet', expected, actual);
}

interface SubmittedBatch {
  readonly id: string | undefined;
}

/** `undefined` means that the wallet refused the batch, so a single transaction can't pay twice. */
async function submitBatch(
  wallet: PayerWallet,
  { chainId, calls }: EvmPaymentPlan,
  from: Address,
): Promise<SubmittedBatch | undefined> {
  const batch = {
    version: '2.0.0',
    chainId: toHexQuantity(chainId),
    from,
    atomicRequired: true,
    calls: calls.map(toRpcCall),
  };
  let response: unknown;
  try {
    response = await wallet.submit({ method: 'wallet_sendCalls', params: [batch] });
  } catch (err: unknown) {
    if (BATCH_REFUSAL_CODES.includes(errorCodeOf(err))) return undefined;
    throw err;
  }
  const id =
    typeof response === 'string' ? response : (response as { readonly id?: unknown } | null)?.id;
  return { id: typeof id === 'string' ? id : undefined };
}

interface CallsReceipt {
  readonly status?: Hex;
  readonly transactionHash?: Hex;
}

interface CallsStatus {
  readonly status?: number;
  readonly receipts?: readonly CallsReceipt[] | null;
}

interface CallsStatusAnswer {
  readonly answer?: CallsStatus | null | undefined;
  readonly error?: unknown;
}

async function askCallsStatus(wallet: PayerWallet, batchId: string): Promise<CallsStatusAnswer> {
  const question = { method: 'wallet_getCallsStatus', params: [batchId] };
  try {
    return { answer: (await answerInTime(wallet.ask(question))) as CallsStatusAnswer['answer'] };
  } catch (error: unknown) {
    return { error };
  }
}

/** `undefined` while the wallet names no transaction. */
function readBatchHash(answer: CallsStatusAnswer['answer'], batchId: string): Hex | undefined {
  const status = answer?.status ?? 0;
  const receipt = answer?.receipts?.[0];
  if (receipt?.status === '0x0') throw new PaymentFailedError('the batch was reverted');
  const wasNeverSent = status >= 400 && status < 500;
  if (wasNeverSent) throw new PaymentFailedError('the wallet gave the batch up');
  // Without a receipt it proves nothing: MetaMask says 500 also for a batch that the payer sped up.
  if (status >= 500) throw new PaymentUnconfirmedError(batchId);
  const hash = receipt?.transactionHash ?? '';
  return isHash(hash) ? hash : undefined;
}

async function waitForBatch(
  wallet: PayerWallet,
  { id }: SubmittedBatch,
  { pollIntervalMs, pollTimeoutMs }: { readonly pollIntervalMs: number; readonly pollTimeoutMs: number },
): Promise<Hex> {
  if (id === undefined) throw new PaymentUnconfirmedError(undefined);
  const deadline = Date.now() + pollTimeoutMs;
  for (;;) {
    // A phone stops the page while its owner is in the wallet, so look once more after the deadline.
    const isLastLook = Date.now() >= deadline;
    const { answer, error } = await askCallsStatus(wallet, id);
    const hash = readBatchHash(answer, id);
    if (hash !== undefined) return hash;
    if (isLastLook || UNKNOWN_METHOD_CODES.includes(errorCodeOf(error))) {
      throw new PaymentUnconfirmedError(id, { cause: error });
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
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
  const payment = { from, chainId: plan.chainId };
  if (plan.kind !== 'eip5792-batch') {
    const [call] = plan.calls;
    if (call === undefined) throw new Error('Payment plan has no calls');
    return { hash: await sendSingle(wallet, call, payment), kind: plan.kind };
  }
  const submitted = await submitBatch(wallet, plan, from);
  if (submitted === undefined) {
    return { hash: await sendSingle(wallet, plan.fallback, payment), kind: 'plain-transfer' };
  }
  onSubmitted?.();
  const hash = await waitForBatch(wallet, submitted, { pollIntervalMs, pollTimeoutMs });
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
    const isNative = isAddressEqual(log.address, EIP7708_SYSTEM_ADDRESS);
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
