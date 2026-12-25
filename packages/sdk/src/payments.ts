import { ZkpayError, decodeId, digestHex } from '@zkpay/core';
import { isTemporary, type ApiClient, type SdkLogger } from './api/client.js';
import type { ListPaymentsResponse, Payment, RegisterPaymentRequest } from './api/types.js';
import { checkDestination } from './destination-check.js';
import {
  DestinationMismatchError,
  DestinationRefusedError,
  SdkConfigError,
  TransportError,
} from './errors.js';
import type { Merchant } from './merchant.js';
import { resolveNetwork } from './networks.js';
import { assertOwnPayment } from './own-ids.js';
import { toCheckoutUrl, type MintParams, type MintedId } from './payment-ids.js';

export interface PaymentDetails {
  readonly metadata?: Readonly<Record<string, string>>;
  /** Your own label, such as an order number. It never changes the payment. Needs an `apiKey`. */
  readonly referenceId?: string;
  /** Where checkout sends the customer afterwards. */
  readonly redirectUrl?: string;
  /** Only without an `apiKey`. With one, add the endpoint in the dashboard. */
  readonly webhookUrl?: string;
}

export interface CreatePaymentParams extends MintParams, PaymentDetails {
  readonly kind?: 'single' | 'reusable' | 'per_customer' | (string & {});
}

export interface CreatedPayment {
  readonly payment: Payment;
  readonly checkoutUrl: string;
}

export interface UnverifiedPayment {
  readonly id: string | undefined;
  /** Why it is not in `data`. */
  readonly error: ZkpayError;
}

export interface PaymentPage {
  readonly data: readonly Payment[];
  /**
   * Payments of your account that failed the check against your own config, such as one that pays a
   * wallet you no longer have in `destinations`. Don't act on them before you know why.
   */
  readonly unverified: readonly UnverifiedPayment[];
  readonly nextCursor: string | null;
}

export interface ListPaymentsParams {
  /** The `nextCursor` of the page before. */
  readonly cursor?: string | null | undefined;
  readonly limit?: number | undefined;
}

export interface PaymentsContext {
  readonly api: ApiClient;
  readonly merchant: Merchant;
  readonly checkoutOrigin: string;
  readonly logger?: SdkLogger | undefined;
}

type OrUndefined<T> = { readonly [K in keyof T]: T[K] | undefined };

const DIGEST_RE = /^[0-9a-f]{64}$/i;

function toRequestBody(
  { id, deposit }: MintedId,
  { kind, metadata, referenceId, redirectUrl, webhookUrl }: CreatePaymentParams,
): OrUndefined<RegisterPaymentRequest> {
  return {
    id,
    deposit_address: deposit.address,
    kind,
    metadata,
    reference_id: referenceId,
    redirect_url: redirectUrl,
    webhook_url: webhookUrl,
  };
}

function readId(answer: unknown): string | undefined {
  const { id } = (answer ?? {}) as Partial<Payment>;
  return typeof id === 'string' ? id : undefined;
}

/** Nothing that the API says about a payment is returned before it agrees with the payment's own id. */
async function verifyPayment(
  answer: unknown,
  { merchant, checkoutOrigin }: PaymentsContext,
): Promise<Payment> {
  const id = readId(answer);
  if (id === undefined) throw new TransportError('The zkpay API answered without a payment');
  const payment = answer as Payment;
  await assertOwnPayment(payment, merchant);
  return { ...payment, checkout_url: toCheckoutUrl(checkoutOrigin, id) };
}

/** The API runs the same check, so this one runs only on the merchant's own RPC. */
async function refuseBadDestination(
  { network }: CreatePaymentParams,
  { merchant, logger }: PaymentsContext,
): Promise<void> {
  const { chains, readers } = merchant;
  if (!readers.isConfigured(resolveNetwork(chains.registry, network))) return;
  const check = await checkDestination(merchant, network);
  if (check.status === 'refused') throw new DestinationRefusedError(network, check.code);
  if (check.status === 'unchecked') {
    const reason = check.cause instanceof Error ? check.cause.message : check.reason;
    logger?.warn('Your RPC could not check the destination', { network, reason });
  }
}

export async function registerPayment(
  params: CreatePaymentParams,
  mint: () => Promise<MintedId>,
  context: PaymentsContext,
): Promise<CreatedPayment> {
  const { api, logger } = context;
  const minted = await mint();
  await refuseBadDestination(params, context);
  let answer: unknown;
  try {
    answer = await api.request({
      method: 'POST',
      path: '/v2/payments',
      body: toRequestBody(minted, params),
      idempotencyKey: minted.digest,
    });
  } catch (err: unknown) {
    if (!isTemporary(err)) throw err;
    throw new TransportError(
      `The payment may exist, look for it with getPayment(error.paymentId). ${(err as Error).message}`,
      { cause: err, paymentId: minted.id },
    );
  }
  const payment = await verifyPayment(answer, context);
  if (payment.id !== minted.id) {
    throw new DestinationMismatchError('id', 'The API returned another payment than the new one');
  }
  for (const { code, message } of payment.warnings ?? []) logger?.warn(message, { code });
  return { payment, checkoutUrl: minted.checkoutUrl };
}

export async function getPayment(id: string, context: PaymentsContext): Promise<Payment> {
  const digest = DIGEST_RE.test(id) ? id.toLowerCase() : digestHex(decodeId(id).payload);
  const answer = await context.api.request({ method: 'GET', path: `/v2/payments/${id}` });
  const payment = await verifyPayment(answer, context);
  if (payment.digest.toLowerCase() !== digest) {
    throw new DestinationMismatchError('id', 'The API returned another payment than you asked for');
  }
  return payment;
}

function toQuery({ cursor, limit }: ListPaymentsParams): Readonly<Record<string, string | number>> {
  if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) {
    throw new SdkConfigError('limit must be a whole number above 0');
  }
  return { ...(cursor ? { cursor } : {}), ...(limit === undefined ? {} : { limit }) };
}

export async function listPayments(
  params: ListPaymentsParams,
  context: PaymentsContext,
): Promise<PaymentPage> {
  const query = toQuery(params);
  const answer = await context.api.request({ method: 'GET', path: '/v2/payments', query });
  const { data: rows, next_cursor: nextCursor = null } = (answer ??
    {}) as Partial<ListPaymentsResponse>;
  if (!Array.isArray(rows)) throw new TransportError('The zkpay API answered without payments');
  const data: Payment[] = [];
  const unverified: UnverifiedPayment[] = [];
  for (const row of rows as readonly unknown[]) {
    try {
      data.push(await verifyPayment(row, context));
    } catch (error: unknown) {
      if (!(error instanceof ZkpayError)) throw error;
      unverified.push({ id: readId(row), error });
    }
  }
  if (unverified.length > 0) {
    context.logger?.warn('Some payments on this page did not pass the check against your config', {
      count: unverified.length,
    });
  }
  return { data, unverified, nextCursor };
}
