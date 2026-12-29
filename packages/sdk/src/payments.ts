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
import { asPayment } from './payment-shape.js';

export interface PaymentDetails {
  readonly metadata?: Readonly<Record<string, string>>;
  /** Your own label, such as an order number. It never changes the payment. Needs an `apiKey`. */
  readonly referenceId?: string;
  /** Where checkout sends the customer afterwards. */
  readonly redirectUrl?: string;
  /** Where checkout sends the customer if they go back before paying. */
  readonly cancelUrl?: string;
  /** Whether checkout enables Fast Return on seen (`'detected'`) or waits for confirmation (`'confirmed'`). */
  readonly returnOn?: 'detected' | 'confirmed';
  /** Seconds before checkout automatically redirects back to `redirectUrl`. `0` disables it. */
  readonly autoRedirectSeconds?: number;
  /** Only without an `apiKey`. With one, add the endpoint in the dashboard. */
  readonly webhookUrl?: string;
}

export interface GetOrCreateChannelParams {
  readonly network: MintParams['network'];
  readonly asset: string;
  readonly referenceId: string;
  readonly destination?: string;
  readonly redirectUrl?: string;
  readonly cancelUrl?: string;
  readonly metadata?: Readonly<Record<string, string>>;
  readonly webhookUrl?: string;
}

export interface ChannelResult {
  readonly payment: Payment;
  readonly checkoutUrl: string;
  readonly depositAddress: string;
}

export interface CreatePaymentParams extends MintParams, PaymentDetails {
  readonly kind?: 'single' | 'per_customer' | (string & {});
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
  {
    kind,
    metadata,
    referenceId,
    redirectUrl,
    cancelUrl,
    returnOn,
    autoRedirectSeconds,
    webhookUrl,
  }: CreatePaymentParams,
): Omit<OrUndefined<RegisterPaymentRequest>, 'kind'> & { readonly kind: CreatePaymentParams['kind'] } {
  return {
    id,
    deposit_address: deposit.address,
    kind,
    metadata,
    reference_id: referenceId,
    redirect_url: redirectUrl,
    cancel_url: cancelUrl,
    return_on: returnOn,
    auto_redirect_seconds: autoRedirectSeconds,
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
  const payment = asPayment(answer);
  await assertOwnPayment(payment, merchant);
  const raw = answer as Partial<Payment>;
  return {
    ...payment,
    checkout_url: toCheckoutUrl(checkoutOrigin, payment.id),
    cancel_url:
      typeof raw.cancel_url === 'string' || raw.cancel_url === null ? raw.cancel_url : null,
    return_on: raw.return_on === 'detected' ? 'detected' : 'confirmed',
    auto_redirect_seconds:
      typeof raw.auto_redirect_seconds === 'number' ? raw.auto_redirect_seconds : 5,
  };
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

export async function getOrCreateChannel(
  params: GetOrCreateChannelParams,
  context: PaymentsContext,
): Promise<ChannelResult> {
  if (typeof params.referenceId !== 'string' || params.referenceId.trim() === '') {
    throw new SdkConfigError('getOrCreateChannel requires a non-empty referenceId');
  }
  const network = resolveNetwork(context.merchant.chains.registry, params.network);
  const answer = await context.api.request({
    method: 'POST',
    path: '/v2/payments',
    body: {
      network: network.caip2,
      asset: params.asset,
      kind: 'per_customer',
      reuse_channel: true,
      reference_id: params.referenceId,
      ...(params.destination === undefined ? {} : { destination: params.destination }),
      ...(params.redirectUrl === undefined ? {} : { redirect_url: params.redirectUrl }),
      ...(params.cancelUrl === undefined ? {} : { cancel_url: params.cancelUrl }),
      ...(params.metadata === undefined ? {} : { metadata: params.metadata }),
      ...(params.webhookUrl === undefined ? {} : { webhook_url: params.webhookUrl }),
    },
  });
  const payment = await verifyPayment(answer, context);
  if (payment.network !== network.caip2) {
    throw new DestinationMismatchError('network', 'The API returned a channel on another network');
  }
  if (payment.kind !== 'per_customer') {
    throw new DestinationMismatchError('kind', 'The API returned a non-channel payment');
  }
  if (payment.owner !== undefined && payment.owner.reference_id !== params.referenceId) {
    throw new DestinationMismatchError(
      'reference_id',
      'The API returned a channel with another reference_id',
    );
  }
  return {
    payment,
    checkoutUrl: payment.checkout_url,
    depositAddress: payment.deposit_address,
  };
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
