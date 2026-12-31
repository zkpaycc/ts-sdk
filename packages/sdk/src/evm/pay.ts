import { digest, type DecodedId, type VerifiedAnchor } from '@zkpay/core';
import { toPrefixedHex } from '@zkpay/core/bytes';
import {
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  parseEventLogs,
  zeroAddress,
  type Address,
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
  readonly chainId: number;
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

/** From EIP-5792, EIP-1193 and JSON-RPC: the wallet can't send this batch, and has sent nothing. */
const BATCH_REFUSAL_CODES = new Set([5700, 5740, 5750, 5760, 4200, -32601]);
const DEFAULT_POLL_INTERVAL_MS = 400;
const DEFAULT_POLL_TIMEOUT_MS = 30_000;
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
  const token = id.terms.asset === undefined ? null : formatEip55Address(id.terms.asset);

  const fallback: EvmCallSpec =
    token === null
      ? { to: deposit, data: '0x', value: amount }
      : {
          to: token,
          data: encodeFunctionData({
            abi: erc20Abi,
            functionName: 'transfer',
            args: [deposit, amount],
          }),
          value: 0n,
        };

  if (amount <= 1n) {
    return {
      kind: 'plain-transfer',
      executionMode: 'plain-transfer',
      factory,
      deposit,
      destination,
      digest: idDigest,
      asset: token,
      amount,
      calls: [fallback],
      fallback,
    };
  }

  if (token === null) {
    if (priorDepositBalance > 0n) {
      if (atomicSupport === 'supported' || atomicSupport === 'ready') {
        const sweepCall: EvmCallSpec = {
          to: factory,
          data: encodeFunctionData({
            abi: ZKPAY_DEPOSIT_FACTORY_ABI,
            functionName: 'sweep',
            args: [destination, idDigest, [zeroAddress]],
          }),
          value: 0n,
        };
        return {
          kind: 'eip5792-batch',
          executionMode: 'direct-settle',
          factory,
          deposit,
          destination,
          digest: idDigest,
          asset: null,
          amount,
          calls: [fallback, sweepCall],
          fallback,
        };
      }
      return {
        kind: 'plain-transfer',
        executionMode: 'plain-transfer',
        factory,
        deposit,
        destination,
        digest: idDigest,
        asset: null,
        amount,
        calls: [fallback],
        fallback,
      };
    }
    const directCall: EvmCallSpec = {
      to: factory,
      data: encodeFunctionData({
        abi: ZKPAY_DEPOSIT_FACTORY_ABI,
        functionName: 'payNative',
        args: [destination, idDigest],
      }),
      value: amount,
    };
    return {
      kind: 'direct-native',
      executionMode: 'direct-settle',
      factory,
      deposit,
      destination,
      digest: idDigest,
      asset: null,
      amount,
      calls: [directCall],
      fallback,
    };
  }

  if (atomicSupport === 'supported' || atomicSupport === 'ready') {
    const sweepCall: EvmCallSpec = {
      to: factory,
      data: encodeFunctionData({
        abi: ZKPAY_DEPOSIT_FACTORY_ABI,
        functionName: 'sweep',
        args: [destination, idDigest, [token]],
      }),
      value: 0n,
    };
    return {
      kind: 'eip5792-batch',
      executionMode: 'direct-settle',
      factory,
      deposit,
      destination,
      digest: idDigest,
      asset: token,
      amount,
      calls: [fallback, sweepCall],
      fallback,
    };
  }

  return {
    kind: 'plain-transfer',
    executionMode: 'plain-transfer',
    factory,
    deposit,
    destination,
    digest: idDigest,
    asset: token,
    amount,
    calls: [fallback],
    fallback,
  };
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

function toHexQuantity(value: bigint): Hex {
  return `0x${value.toString(16)}`;
}

/** `undefined` means that the wallet refused the batch, so a single transaction can't pay twice. */
async function submitBatch(
  provider: Eip1193Like,
  { plan, from, chainId }: Pick<SendEvmPaymentOptions, 'plan' | 'from' | 'chainId'>,
): Promise<string | undefined> {
  let response: unknown;
  try {
    response = await provider.request({
      method: 'wallet_sendCalls',
      params: [
        {
          version: '2.0.0',
          chainId: `0x${chainId.toString(16)}`,
          from,
          atomicRequired: true,
          calls: plan.calls.map((c) => ({
            to: c.to,
            data: c.data,
            ...(c.value > 0n ? { value: toHexQuantity(c.value) } : {}),
          })),
        },
      ],
    });
  } catch (err: unknown) {
    const code = errorCodeOf(err);
    if (code !== undefined && BATCH_REFUSAL_CODES.has(code)) return undefined;
    throw err;
  }
  const batchId =
    typeof response === 'string' ? response : (response as { readonly id?: string } | null)?.id;
  if (typeof batchId !== 'string') throw new PaymentUnconfirmedError(undefined);
  return batchId;
}

async function resolveCallsStatusTxHash(
  provider: Eip1193Like,
  batchId: string,
  pollIntervalMs: number,
  pollTimeoutMs: number,
): Promise<Hex> {
  const deadline = Date.now() + pollTimeoutMs;
  for (;;) {
    const raw = await provider
      .request({ method: 'wallet_getCallsStatus', params: [batchId] })
      .catch((cause: unknown) => {
        throw new PaymentUnconfirmedError(batchId, { cause });
      });
    const status = raw as {
      readonly status?: number;
      readonly receipts?: readonly { readonly transactionHash?: Hex }[];
    } | null;
    const hash = status?.receipts?.[0]?.transactionHash;
    if (typeof hash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(hash)) {
      return hash;
    }
    if (status?.status !== undefined && status.status >= 400) {
      throw new Error(`Batched wallet call failed with status ${String(status.status)}`);
    }
    if (Date.now() >= deadline) throw new PaymentUnconfirmedError(batchId);
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
}

function assertOnNetwork(chainId: number, walletChainId: number): void {
  if (walletChainId === chainId) return;
  const [expected, actual] = [`eip155:${String(chainId)}`, `eip155:${String(walletChainId)}`];
  throw new WrongNetworkError('The wallet', expected, actual);
}

async function sendSingleCallViaProvider(
  provider: Eip1193Like,
  from: Address,
  call: EvmCallSpec,
): Promise<Hex> {
  const hash = await provider.request({
    method: 'eth_sendTransaction',
    params: [
      {
        from,
        to: call.to,
        data: call.data,
        ...(call.value > 0n ? { value: toHexQuantity(call.value) } : {}),
      },
    ],
  });
  if (typeof hash !== 'string' || !hash.startsWith('0x')) {
    throw new Error('Wallet did not return a transaction hash');
  }
  return hash as Hex;
}

export async function sendEvmPayment({
  plan,
  from,
  chainId,
  provider,
  walletClient,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  pollTimeoutMs = DEFAULT_POLL_TIMEOUT_MS,
  onSubmitted,
}: SendEvmPaymentOptions): Promise<{ readonly hash: Hex; readonly kind: EvmPaymentPlan['kind'] }> {
  const sendSingle = async (call: EvmCallSpec): Promise<Hex> => {
    if (walletClient !== undefined) {
      assertOnNetwork(chainId, await walletClient.getChainId());
      return walletClient.sendTransaction({
        account: from,
        chain: walletClient.chain ?? null,
        to: call.to,
        data: call.data,
        value: call.value,
      });
    }
    if (provider === undefined) {
      throw new Error('sendEvmPayment requires either an EIP-1193 provider or a viem walletClient');
    }
    assertOnNetwork(chainId, Number(await provider.request({ method: 'eth_chainId' })));
    return sendSingleCallViaProvider(provider, from, call);
  };

  if (plan.kind === 'eip5792-batch') {
    const eip1193 =
      provider ?? (walletClient as unknown as Eip1193Like | undefined);
    if (eip1193 === undefined) {
      throw new Error('sendEvmPayment requires either an EIP-1193 provider or a viem walletClient');
    }
    const batchId = await submitBatch(eip1193, { plan, from, chainId });
    if (batchId === undefined) {
      return { hash: await sendSingle(plan.fallback), kind: 'plain-transfer' };
    }
    onSubmitted?.();
    const hash = await resolveCallsStatusTxHash(eip1193, batchId, pollIntervalMs, pollTimeoutMs);
    return { hash, kind: 'eip5792-batch' };
  }

  const [call] = plan.calls;
  if (call === undefined) throw new Error('Payment plan has no calls');
  const hash = await sendSingle(call);
  return { hash, kind: plan.kind };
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
