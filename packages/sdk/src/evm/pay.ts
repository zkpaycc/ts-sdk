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
  /** Existing balance sitting on the deposit contract for this asset; when > 0 for native coin, payNative would leave it stranded. */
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

const PRE_SUBMISSION_FALLBACK_CODES = new Set([5700, 5740, 5750, -32601, 4200]);
const USER_REJECTED_CODE = 4001;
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

async function resolveCallsStatusTxHash(
  provider: Eip1193Like,
  batchId: string,
  pollIntervalMs: number,
  pollTimeoutMs: number,
): Promise<Hex> {
  const deadline = Date.now() + pollTimeoutMs;
  for (;;) {
    const raw = await provider.request({
      method: 'wallet_getCallsStatus',
      params: [batchId],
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
    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for wallet batch transaction hash');
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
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
    return sendSingleCallViaProvider(provider, from, call);
  };

  if (plan.kind === 'eip5792-batch') {
    const eip1193 =
      provider ?? (walletClient as unknown as Eip1193Like | undefined);
    if (eip1193 === undefined) {
      throw new Error('sendEvmPayment requires either an EIP-1193 provider or a viem walletClient');
    }
    const chainHex = `0x${chainId.toString(16)}`;
    try {
      const response = await eip1193.request({
        method: 'wallet_sendCalls',
        params: [
          {
            version: '2.0.0',
            chainId: chainHex,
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
      const batchId =
        typeof response === 'string'
          ? response
          : (response as { readonly id?: string } | null)?.id;
      if (typeof batchId !== 'string') {
        throw new Error('Wallet did not return a batch identifier');
      }
      onSubmitted?.();
      const hash = await resolveCallsStatusTxHash(eip1193, batchId, pollIntervalMs, pollTimeoutMs);
      return { hash, kind: 'eip5792-batch' };
    } catch (err: unknown) {
      const code = errorCodeOf(err);
      if (code === USER_REJECTED_CODE) throw err;
      if (code !== undefined && PRE_SUBMISSION_FALLBACK_CODES.has(code)) {
        const hash = await sendSingle(plan.fallback);
        return { hash, kind: 'plain-transfer' };
      }
      throw err;
    }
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
