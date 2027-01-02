import type { Signer } from '@mysten/sui/cryptography';
import { coinWithBalance, Transaction } from '@mysten/sui/transactions';
import {
  PaymentFailedError,
  PaymentUnconfirmedError,
  UnsupportedAnchorError,
  digest,
  type DecodedId,
  type VerifiedAnchor,
} from '@zkpay/core';
import type { SuiCoinObject } from '../types.js';
import { formatSuiAddress, normalizeSuiAddress, parseSuiAddress } from './address.js';
import { SUI_NATIVE_COIN_TYPE, decodeSuiAssetCoinType, normalizeSuiCoinType } from './coin-type.js';
import { deriveDeposit } from './deposit.js';
import { parseSuiSweptEvent } from './events.js';
import { schemeConstants } from './scheme.js';
import { createSweepCalls } from './sweep-calls.js';

export type SuiExecutionMode = 'direct-settle' | 'plain-transfer';

export type SuiAtomicCapability = 'supported';

export interface BuildSuiPaymentParams {
  readonly id: DecodedId;
  readonly anchor: VerifiedAnchor;
  readonly sender: string;
  readonly amount: bigint;
  readonly mode?: SuiExecutionMode;
  readonly priorReceivingCoins?: readonly SuiCoinObject[];
}

export interface SuiPaymentPlan {
  readonly executionMode: SuiExecutionMode;
  readonly packageId: string;
  readonly registryId: string;
  readonly deposit: string;
  readonly destination: string;
  readonly coinType: string;
  readonly amount: bigint;
  readonly transaction: Transaction;
}

export interface DecodedSuiReceiptSettlement {
  readonly deposit: string;
  readonly destination: string;
  readonly coinType: string;
  readonly merchantAmount: bigint;
  readonly feeAmount: bigint;
}

export interface DecodedSuiPaymentReceipt {
  readonly credits: readonly { readonly to: string; readonly coinType: string; readonly amount: bigint }[];
  readonly settlements: readonly DecodedSuiReceiptSettlement[];
}

export function detectAtomicCapability(): Promise<SuiAtomicCapability> {
  return Promise.resolve('supported');
}

function requirePackageId({ constants }: VerifiedAnchor): string {
  const { packageId } = constants;
  if (typeof packageId === 'string') return packageId;
  throw new UnsupportedAnchorError('The anchor does not name its Sui package', 'not-deployed');
}

export function planPayment({
  id,
  anchor,
  sender,
  amount,
  mode,
  priorReceivingCoins = [],
}: BuildSuiPaymentParams): SuiPaymentPlan {
  if (amount <= 0n) throw new RangeError('Payment amount must be positive');
  const packageId = requirePackageId(anchor);
  const registryId = formatSuiAddress(anchor.anchor);
  const deposit = deriveDeposit(id, anchor).address;
  const destination = formatSuiAddress(id.fields.destination);
  const coinType = decodeSuiAssetCoinType(id.terms.asset);
  const normalizedType = normalizeSuiCoinType(coinType);
  const isSui = normalizedType === normalizeSuiCoinType(SUI_NATIVE_COIN_TYPE);

  const transaction = new Transaction();
  transaction.setSender(formatSuiAddress(parseSuiAddress(sender)));
  const plan = { packageId, registryId, deposit, destination, coinType, amount, transaction };

  if (amount <= 1n || mode === 'plain-transfer') {
    const coin = isSui
      ? transaction.splitCoins(transaction.gas, [transaction.pure.u64(amount)])
      : transaction.add(coinWithBalance({ balance: amount, type: coinType }));
    transaction.transferObjects([coin], transaction.pure.address(deposit));
    return { ...plan, executionMode: 'plain-transfer' };
  }

  const calls = createSweepCalls(transaction, {
    packageId,
    registryId,
    destination,
    digest: digest(id.payload),
  });

  if (priorReceivingCoins.length > 0) {
    calls.sweepCoins(coinType, priorReceivingCoins);
  }

  calls.pay(coinType, transaction.add(coinWithBalance({ balance: amount, type: coinType })));

  return { ...plan, executionMode: 'direct-settle' };
}

export async function sendPayment({
  plan,
  signer,
  client,
}: {
  readonly plan: SuiPaymentPlan;
  readonly signer: Signer;
  readonly client: {
    signAndExecuteTransaction(input: {
      readonly signer: Signer;
      readonly transaction: Transaction;
    }): Promise<{
      readonly Transaction?: { readonly digest?: string };
      readonly FailedTransaction?: {
        readonly digest?: string;
        readonly status?: { readonly error?: { readonly message?: string } | null };
      };
    }>;
  };
}): Promise<{ readonly digest: string; readonly executionMode: SuiExecutionMode }> {
  const result = await client.signAndExecuteTransaction({ signer, transaction: plan.transaction });
  if (result.FailedTransaction !== undefined) {
    const cause = result.FailedTransaction.status?.error;
    throw new PaymentFailedError(cause?.message ?? 'its transaction failed', { cause });
  }
  const txDigest = result.Transaction?.digest;
  if (txDigest === undefined) throw new PaymentUnconfirmedError();
  return { digest: txDigest, executionMode: plan.executionMode };
}

export interface SuiReceiptEventInput {
  readonly type: string;
  readonly bcs: Uint8Array;
}

export interface SuiReceiptBalanceChangeInput {
  readonly address: string;
  readonly coinType: string;
  readonly amount: string | bigint;
}

export function decodePaymentReceipt(
  input: {
    readonly events: readonly SuiReceiptEventInput[];
    readonly balanceChanges: readonly SuiReceiptBalanceChangeInput[];
  },
  context: {
    readonly packageId: string;
    readonly deposit?: string;
  },
): DecodedSuiPaymentReceipt {
  const { registryModule } = schemeConstants();
  const expectedType = `${normalizeSuiAddress(context.packageId)}::${registryModule}::Swept`;
  const targetDeposit = context.deposit === undefined ? undefined : normalizeSuiAddress(context.deposit);

  const settlements: DecodedSuiReceiptSettlement[] = [];
  for (const event of input.events) {
    if (normalizeSuiCoinType(event.type) !== expectedType) continue;
    const parsed = parseSuiSweptEvent(event.bcs);
    const deposit = normalizeSuiAddress(parsed.deposit);
    if (targetDeposit !== undefined && deposit !== targetDeposit) continue;
    settlements.push({
      deposit,
      destination: normalizeSuiAddress(parsed.destination),
      coinType: normalizeSuiCoinType(parsed.coinType),
      merchantAmount: parsed.merchantAmount,
      feeAmount: parsed.feeAmount,
    });
  }

  const gains = new Map<string, { readonly to: string; readonly coinType: string; readonly amount: bigint }>();
  for (const change of input.balanceChanges) {
    const to = normalizeSuiAddress(change.address);
    const coinType = normalizeSuiCoinType(change.coinType);
    const key = `${to} ${coinType}`;
    const current = gains.get(key)?.amount ?? 0n;
    gains.set(key, { to, coinType, amount: current + BigInt(change.amount) });
  }
  for (const settled of settlements) {
    const key = `${settled.deposit} ${settled.coinType}`;
    const current = gains.get(key)?.amount ?? 0n;
    gains.set(key, {
      to: settled.deposit,
      coinType: settled.coinType,
      amount: current + settled.merchantAmount + settled.feeAmount,
    });
  }

  const credits = [...gains.values()].filter(({ amount }) => amount > 0n);
  return { credits, settlements };
}
