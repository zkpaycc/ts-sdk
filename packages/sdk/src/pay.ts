import type { DecodedId, VerifiedAnchor } from '@zkpay/core';

export type PaymentExecutionMode = 'direct-settle' | 'plain-transfer';

export interface UnifiedPaymentPlan {
  readonly family: 'eip155' | 'solana' | 'sui';
  readonly executionMode: PaymentExecutionMode;
  readonly deposit: string;
  readonly destination: string;
  readonly amount: bigint;
  readonly plan: unknown;
}

export interface UnifiedPlanPaymentParams {
  readonly id: DecodedId;
  readonly anchor: VerifiedAnchor;
  readonly amount: bigint;
  readonly sender?: string;
  readonly evmAtomicSupport?: 'supported' | 'ready' | 'unsupported';
  readonly suiFundingMode?: 'coin' | 'balance';
  readonly solanaRpc?: unknown;
}

export interface UnifiedPayReceipt {
  readonly family: 'eip155' | 'solana' | 'sui';
  readonly credits: readonly { readonly to: string; readonly asset: string | null; readonly amount: bigint }[];
  readonly settlements: readonly {
    readonly kind: 'swept' | 'deferred';
    readonly deposit: string;
    readonly asset: string | null;
    readonly merchantAmount: bigint;
    readonly feeAmount: bigint;
  }[];
}

const FAMILY_MODULES = {
  evm: './evm/pay.js',
  solana: './solana/pay.js',
  sui: './sui/pay.js',
} as const;

function loadFamilyModule<T>(family: keyof typeof FAMILY_MODULES): Promise<T> {
  const specifier: string = FAMILY_MODULES[family];
  return import(/* @vite-ignore */ specifier) as Promise<T>;
}

interface EvmPayModule {
  readonly planEvmPayment: (params: {
    readonly id: DecodedId;
    readonly anchor: VerifiedAnchor;
    readonly amount: bigint;
    readonly atomicSupport?: 'supported' | 'ready' | 'unsupported';
  }) => {
    readonly executionMode: PaymentExecutionMode;
    readonly deposit: string;
    readonly destination: string;
  };
  readonly sendEvmPayment: (options: Record<string, unknown>) => Promise<{
    readonly hash: string;
    readonly kind: string;
  }>;
  readonly decodeEvmPaymentReceipt: (
    logs: unknown,
    context: Record<string, unknown>,
  ) => {
    readonly transfers: readonly { readonly to: string; readonly asset: string | null; readonly amount: bigint }[];
    readonly settlements: readonly {
      readonly kind: 'swept' | 'deferred';
      readonly deposit: string;
      readonly asset: string | null;
      readonly merchantAmount: bigint;
      readonly feeAmount: bigint;
    }[];
  };
}

interface SolanaPayModule {
  readonly prepareSolanaPayment: (params: {
    readonly id: DecodedId;
    readonly anchor: VerifiedAnchor;
    readonly payer: string;
    readonly amount: bigint;
    readonly rpc?: unknown;
  }) => Promise<{
    readonly executionMode: PaymentExecutionMode;
    readonly deposit: string;
    readonly destination: string;
  }>;
  readonly sendSolanaPayment: (options: Record<string, unknown>) => Promise<{ readonly signature: string }>;
  readonly decodeSolanaPaymentReceipt: (
    receipt: unknown,
    context: Record<string, unknown>,
  ) => {
    readonly credits: readonly { readonly to: string; readonly mint: string | null; readonly amount: bigint }[];
    readonly settlements: readonly {
      readonly kind: 'swept' | 'deferred';
      readonly deposit: string;
      readonly mint: string | null;
      readonly merchantAmount: bigint;
      readonly feeAmount: bigint;
    }[];
  };
}

interface SuiPayModule {
  readonly buildSuiPaymentTransaction: (params: {
    readonly id: DecodedId;
    readonly anchor: VerifiedAnchor;
    readonly sender: string;
    readonly amount: bigint;
    readonly fundingMode?: 'coin' | 'balance';
  }) => {
    readonly executionMode: PaymentExecutionMode;
    readonly deposit: string;
    readonly destination: string;
  };
  readonly sendSuiPayment: (options: Record<string, unknown>) => Promise<{ readonly digest: string }>;
  readonly decodeSuiPaymentReceipt: (
    receipt: unknown,
    context: Record<string, unknown>,
  ) => {
    readonly credits: readonly { readonly to: string; readonly coinType: string; readonly amount: bigint }[];
    readonly settlements: readonly {
      readonly deposit: string;
      readonly coinType: string;
      readonly merchantAmount: bigint;
      readonly feeAmount: bigint;
    }[];
  };
}

export async function planPayment(params: UnifiedPlanPaymentParams): Promise<UnifiedPaymentPlan> {
  const { id, anchor, amount } = params;
  if (anchor.family === 'eip155') {
    const { planEvmPayment } = await loadFamilyModule<EvmPayModule>('evm');
    const plan = planEvmPayment({
      id,
      anchor,
      amount,
      ...(params.evmAtomicSupport === undefined ? {} : { atomicSupport: params.evmAtomicSupport }),
    });
    return {
      family: 'eip155',
      executionMode: plan.executionMode,
      deposit: plan.deposit,
      destination: plan.destination,
      amount,
      plan,
    };
  }
  if (anchor.family === 'solana') {
    if (params.sender === undefined) {
      throw new RangeError('Solana payment planning requires sender');
    }
    const { prepareSolanaPayment } = await loadFamilyModule<SolanaPayModule>('solana');
    const plan = await prepareSolanaPayment({
      id,
      anchor,
      payer: params.sender,
      amount,
      ...(params.solanaRpc === undefined ? {} : { rpc: params.solanaRpc }),
    });
    return {
      family: 'solana',
      executionMode: plan.executionMode,
      deposit: plan.deposit,
      destination: plan.destination,
      amount,
      plan,
    };
  }
  if (params.sender === undefined) {
    throw new RangeError('Sui payment planning requires sender');
  }
  const { buildSuiPaymentTransaction } = await loadFamilyModule<SuiPayModule>('sui');
  const plan = buildSuiPaymentTransaction({
    id,
    anchor,
    sender: params.sender,
    amount,
    ...(params.suiFundingMode === undefined ? {} : { fundingMode: params.suiFundingMode }),
  });
  return {
    family: 'sui',
    executionMode: plan.executionMode,
    deposit: plan.deposit,
    destination: plan.destination,
    amount,
    plan,
  };
}

export async function pay(
  unified: UnifiedPaymentPlan,
  options: Record<string, unknown>,
): Promise<{ readonly hash: string; readonly executionMode: PaymentExecutionMode }> {
  if (unified.family === 'eip155') {
    const { sendEvmPayment } = await loadFamilyModule<EvmPayModule>('evm');
    const result = await sendEvmPayment({ ...options, plan: unified.plan });
    return {
      hash: result.hash,
      executionMode: result.kind === 'plain-transfer' ? 'plain-transfer' : 'direct-settle',
    };
  }
  if (unified.family === 'solana') {
    const { sendSolanaPayment } = await loadFamilyModule<SolanaPayModule>('solana');
    const result = await sendSolanaPayment({ ...options, plan: unified.plan });
    return { hash: result.signature, executionMode: unified.executionMode };
  }
  const { sendSuiPayment } = await loadFamilyModule<SuiPayModule>('sui');
  const result = await sendSuiPayment({ ...options, plan: unified.plan });
  return { hash: result.digest, executionMode: unified.executionMode };
}

export async function readPaymentReceipt(
  family: 'eip155' | 'solana' | 'sui',
  receipt: unknown,
  context: Record<string, unknown>,
): Promise<UnifiedPayReceipt> {
  if (family === 'eip155') {
    const { decodeEvmPaymentReceipt } = await loadFamilyModule<EvmPayModule>('evm');
    const decoded = decodeEvmPaymentReceipt(receipt, context);
    return {
      family: 'eip155',
      credits: decoded.transfers.map((t) => ({ to: t.to, asset: t.asset, amount: t.amount })),
      settlements: decoded.settlements.map((s) => ({
        kind: s.kind,
        deposit: s.deposit,
        asset: s.asset,
        merchantAmount: s.merchantAmount,
        feeAmount: s.feeAmount,
      })),
    };
  }
  if (family === 'solana') {
    const { decodeSolanaPaymentReceipt } = await loadFamilyModule<SolanaPayModule>('solana');
    const decoded = decodeSolanaPaymentReceipt(receipt, context);
    return {
      family: 'solana',
      credits: decoded.credits.map((c) => ({ to: c.to, asset: c.mint, amount: c.amount })),
      settlements: decoded.settlements.map((s) => ({
        kind: s.kind,
        deposit: s.deposit,
        asset: s.mint,
        merchantAmount: s.merchantAmount,
        feeAmount: s.feeAmount,
      })),
    };
  }
  const { decodeSuiPaymentReceipt } = await loadFamilyModule<SuiPayModule>('sui');
  const decoded = decodeSuiPaymentReceipt(receipt, context);
  return {
    family: 'sui',
    credits: decoded.credits.map((c) => ({ to: c.to, asset: c.coinType, amount: c.amount })),
    settlements: decoded.settlements.map((s) => ({
      kind: 'swept',
      deposit: s.deposit,
      asset: s.coinType,
      merchantAmount: s.merchantAmount,
      feeAmount: s.feeAmount,
    })),
  };
}
