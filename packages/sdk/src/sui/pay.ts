import { bcs } from '@mysten/sui/bcs';
import type { Signer } from '@mysten/sui/cryptography';
import { coinWithBalance, Transaction } from '@mysten/sui/transactions';
import {
  UnsupportedAnchorError,
  digest,
  type DecodedId,
  type SuiCoinObject,
  type VerifiedAnchor,
} from '@zkpay/core';
import { formatSuiAddress, normalizeSuiAddress, parseSuiAddress } from './address.js';
import { SUI_NATIVE_COIN_TYPE, decodeSuiAssetCoinType } from './coin-type.js';
import { deriveDeposit } from './deposit.js';
import { schemeConstants } from './scheme.js';
import { createSweepCalls } from './sweep-calls.js';

export type SuiExecutionMode = 'direct-settle' | 'plain-transfer';

export type SuiFundingMode = 'coin' | 'balance';

export interface BuildSuiPaymentParams {
  readonly id: DecodedId;
  readonly anchor: VerifiedAnchor;
  readonly sender: string;
  readonly amount: bigint;
  readonly fundingMode?: SuiFundingMode;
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

const SweptEvent = bcs.struct('Swept', {
  registry: bcs.Address,
  deposit: bcs.Address,
  destination: bcs.Address,
  digest: bcs.byteVector(),
  coinType: bcs.string(),
  merchantAmount: bcs.u64(),
  feeAmount: bcs.u64(),
});

function requirePackageId({ constants }: VerifiedAnchor): string {
  const { packageId } = constants;
  if (typeof packageId === 'string') return packageId;
  throw new UnsupportedAnchorError('The anchor does not name its Sui package', 'not-deployed');
}

function normalizeCoinType(raw: string): string {
  const [addr = '', ...rest] = raw.split('::');
  const prefixed = addr.startsWith('0x') ? addr : `0x${addr}`;
  return [normalizeSuiAddress(prefixed), ...rest].join('::');
}

export function buildSuiPaymentTransaction({
  id,
  anchor,
  sender,
  amount,
  fundingMode = 'coin',
  priorReceivingCoins = [],
}: BuildSuiPaymentParams): SuiPaymentPlan {
  if (amount <= 0n) throw new RangeError('Payment amount must be positive');
  const packageId = requirePackageId(anchor);
  const registryId = formatSuiAddress(anchor.anchor);
  const deposit = deriveDeposit(id, anchor).address;
  const destination = formatSuiAddress(id.fields.destination);
  const coinType = decodeSuiAssetCoinType(id.terms.asset);
  const normalizedType = normalizeCoinType(coinType);
  const isSui = normalizedType === normalizeCoinType(SUI_NATIVE_COIN_TYPE);

  const transaction = new Transaction();
  transaction.setSender(formatSuiAddress(parseSuiAddress(sender)));

  if (amount <= 1n) {
    const coin = isSui
      ? transaction.splitCoins(transaction.gas, [transaction.pure.u64(amount)])
      : transaction.add(coinWithBalance({ balance: amount, type: coinType }));
    transaction.transferObjects([coin], transaction.pure.address(deposit));
    return {
      executionMode: 'plain-transfer',
      packageId,
      registryId,
      deposit,
      destination,
      coinType,
      amount,
      transaction,
    };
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

  if (fundingMode === 'balance') {
    const balance = transaction.balance({ balance: amount, type: coinType });
    calls.payBalance(coinType, balance);
  } else {
    const coin = transaction.add(coinWithBalance({ balance: amount, type: coinType }));
    calls.pay(coinType, coin);
  }

  return {
    executionMode: 'direct-settle',
    packageId,
    registryId,
    deposit,
    destination,
    coinType,
    amount,
    transaction,
  };
}

export async function sendSuiPayment({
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
      readonly digest?: string;
    }>;
  };
}): Promise<{ readonly digest: string; readonly executionMode: SuiExecutionMode }> {
  const result = await client.signAndExecuteTransaction({ signer, transaction: plan.transaction });
  if (result.FailedTransaction !== undefined) {
    throw new Error(
      result.FailedTransaction.status?.error?.message ?? 'Sui payment transaction failed',
    );
  }
  const txDigest = result.Transaction?.digest ?? result.digest;
  if (txDigest === undefined) {
    throw new Error('Sui client did not return a transaction digest');
  }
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

export function decodeSuiPaymentReceipt(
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
    if (event.type !== expectedType) continue;
    const parsed = SweptEvent.parse(event.bcs);
    const deposit = normalizeSuiAddress(parsed.deposit);
    if (targetDeposit !== undefined && deposit !== targetDeposit) continue;
    settlements.push({
      deposit,
      destination: normalizeSuiAddress(parsed.destination),
      coinType: normalizeCoinType(parsed.coinType),
      merchantAmount: BigInt(parsed.merchantAmount),
      feeAmount: BigInt(parsed.feeAmount),
    });
  }

  const gains = new Map<string, { readonly to: string; readonly coinType: string; readonly amount: bigint }>();
  for (const change of input.balanceChanges) {
    const to = normalizeSuiAddress(change.address);
    const coinType = normalizeCoinType(change.coinType);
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
