import { ZkpayError, decodeId, digestHex, type AnyFamilyAdapter, type AssetRef } from '@zkpay/core';
import type { Network } from '@zkpay/registry';
import { toAtomicAmount } from './amounts.js';
import { anchorForNewPayment } from './anchors.js';
import { isTemporary, type ApiClient, type SdkLogger } from './api/client.js';
import type { ListPaymentsResponse, Payment, RegisterPaymentRequest } from './api/types.js';
import { resolveAsset } from './assets.js';
import { adapterOn } from './chains.js';
import { validateDestinationOn } from './destination-check.js';
import {
  DestinationMismatchError,
  DestinationRefusedError,
  SdkConfigError,
  TransportError,
  ZkpayApiError,
  type PaymentTrace,
} from './errors.js';
import type { Merchant } from './merchant.js';
import { resolveNetwork } from './networks.js';
import { assertValidPayment } from './own-ids.js';
import { isSameId, isSameTime } from './payment-check.js';
import { toCheckoutUrl, type MintParams, type MintedId } from './payment-ids.js';
import { asPayment } from './payment-shape.js';
import { assertNotPast, toUnixSeconds } from './quote-expiry.js';

export interface PaymentDetails {
  readonly metadata?: Readonly<Record<string, string>>;
  /** Needs an `apiKey`. */
  readonly referenceId?: string;
  readonly redirectUrl?: string;
  readonly cancelUrl?: string;
  /**
   * `'detected'` sends the customer back before the payment is final, so don't ship on their
   * return.
   */
  readonly returnOn?: 'detected' | 'confirmed';
  /** `0` turns the automatic redirect off. */
  readonly autoRedirectSeconds?: number;
  /**
   * Where zkpay delivers events for this payment. Works with or without an `apiKey`: when `apiKey`
   * is set, this overrides your dashboard webhook endpoints for this payment only (account events
   * still go to dashboard endpoints).
   */
  readonly webhookUrl?: string;
}

export interface GetOrCreateChannelParams {
  readonly network: MintParams['network'];
  readonly asset: string;
  readonly referenceId: string;
  readonly redirectUrl?: string;
  readonly cancelUrl?: string;
  readonly metadata?: Readonly<Record<string, string>>;
  /**
   * Overrides your dashboard webhook endpoints for this channel only when the channel is created.
   */
  readonly webhookUrl?: string;
}

export interface CreatePaymentParams extends MintParams, PaymentDetails {
  /**
   * Required when `apiKey` is not set. When `apiKey` is set, leave it out: your account always
   * uses its active destination from the dashboard, and passing `destination` throws
   * `SdkConfigError`.
   */
  readonly destination?: string;
  readonly kind?: 'single' | 'per_customer' | (string & {});
  /**
   * Needs an `apiKey`. Any text of your own, such as an order number. For 24 hours, a call with the
   * same key and the same options returns the same payment.
   */
  readonly idempotencyKey?: string;
}

export interface CreatePaymentIdParams extends MintParams {
  /** The wallet address that receives the payment. */
  readonly destination: string;
}

export interface ChannelResult {
  readonly payment: Payment;
  readonly checkoutUrl: string;
  readonly depositAddress: string;
}

export interface CreatedPayment {
  readonly payment: Payment;
  readonly checkoutUrl: string;
}

export interface UnverifiedPayment {
  readonly id: string | undefined;
  readonly error: ZkpayError;
}

export interface PaymentPage {
  readonly data: readonly Payment[];
  /**
   * Payments that failed integrity verification against their own ID, contract anchor, or derived
   * deposit address. Find out why before you act on them.
   */
  readonly unverified: readonly UnverifiedPayment[];
  readonly nextCursor: string | null;
}

export interface ListPaymentsParams {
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

type RequestBody = Omit<OrUndefined<RegisterPaymentRequest>, 'kind'> & {
  readonly kind: CreatePaymentParams['kind'];
};

const IDEMPOTENCY_KEY_RE = /^(?! )[\x20-\x7e]{1,255}(?<! )$/;

function toDetails({
  metadata,
  referenceId,
  redirectUrl,
  cancelUrl,
  returnOn,
  autoRedirectSeconds,
  webhookUrl,
}: PaymentDetails): Partial<RequestBody> {
  return {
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

function toRfc3339UtcSeconds(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace('.000Z', 'Z');
}

function resolveTerms(
  params: Pick<MintParams, 'network'> & { readonly asset: MintParams['asset'] },
  { chains }: Merchant,
): { readonly network: Network; readonly adapter: AnyFamilyAdapter; readonly asset: AssetRef } {
  const network = resolveNetwork(chains.registry, params.network);
  const adapter = adapterOn(chains, network);
  return { network, adapter, asset: resolveAsset(params.asset, network, chains.registry, adapter) };
}

function readIdempotencyKey({ idempotencyKey }: CreatePaymentParams): string {
  if (idempotencyKey === undefined) return globalThis.crypto.randomUUID();
  if (typeof idempotencyKey === 'string' && IDEMPOTENCY_KEY_RE.test(idempotencyKey)) {
    return idempotencyKey;
  }
  throw new SdkConfigError(
    'idempotencyKey must be 1 to 255 printable ASCII characters, without a space at either end',
  );
}

async function verifyPayment(
  answer: unknown,
  { merchant, checkoutOrigin }: PaymentsContext,
): Promise<Payment> {
  const payment = asPayment(answer);
  await assertValidPayment(payment, merchant);
  return { ...payment, checkout_url: toCheckoutUrl(checkoutOrigin, payment.id) };
}

function addTrace(err: unknown, trace: PaymentTrace): unknown {
  if (!isTemporary(err)) return err;
  const advice =
    trace.paymentId === undefined
      ? 'make the same call again with error.idempotencyKey'
      : 'look for it with getPayment(error.paymentId)';
  const { message: reason } = err;
  const message = `The payment may exist, so ${advice}. ${reason}`;
  if (err instanceof TransportError) return new TransportError(message, { ...trace, cause: err });
  const { status, code, param, requestId, details } = err;
  const answer = { status, code, param, requestId, details };
  return new ZkpayApiError({ ...answer, ...trace, message, cause: err });
}

/** The API may have stored the payment although no usable answer came back. */
async function postPayment(
  body: unknown,
  idempotencyKey: string,
  trace: PaymentTrace,
  context: PaymentsContext,
): Promise<Payment> {
  try {
    const request = { method: 'POST', path: '/v2/payments', body, idempotencyKey } as const;
    return await verifyPayment(await context.api.request(request), context);
  } catch (err: unknown) {
    throw addTrace(err, trace);
  }
}

/** The API runs the same check, so this one runs only on the merchant's own RPC. */
async function refuseBadDestination(
  network: CreatePaymentParams['network'],
  address: string,
  { merchant, logger }: PaymentsContext,
): Promise<void> {
  const { chains, readers } = merchant;
  if (!readers.isConfigured(resolveNetwork(chains.registry, network))) return;
  const validated = await validateDestinationOn(merchant, network, address);
  const check = validated.results[0]?.check;
  if (check?.status === 'refused') throw new DestinationRefusedError(network, check.code);
  if (check?.status === 'unchecked') {
    const reason = check.cause instanceof Error ? check.cause.message : check.reason;
    logger?.warn('Your RPC could not check the destination', { network, reason });
  }
}

/** The id proves the payment only against itself, so the API could still answer with another one. */
function assertAsAsked(payment: Payment, asked: RequestBody): void {
  const { quote_expiry: expiry, kind, reference_id: reference } = asked;
  const isAsAsked = {
    network: payment.network === asked.network,
    asset: isSameId(payment.asset, asked.asset ?? null),
    amount: payment.amount === (asked.amount ?? null),
    quote_expiry: isSameTime(
      payment.quote_expiry,
      expiry === undefined ? undefined : Date.parse(expiry) / 1000,
    ),
    kind: kind === undefined || payment.kind === kind,
    reference_id: reference === undefined || payment.owner?.reference_id === reference,
  };
  const field = Object.entries(isAsAsked).find(([, isSame]) => !isSame)?.[0];
  if (field === undefined) return;
  throw new DestinationMismatchError(field, `The API returned a payment with another ${field}`);
}

function logWarnings({ warnings }: Payment, { logger }: PaymentsContext): void {
  for (const { code, message } of warnings ?? []) logger?.warn(message, { code });
}

export async function createPaymentWithTerms(
  params: CreatePaymentParams,
  context: PaymentsContext,
): Promise<CreatedPayment> {
  if (params.destination !== undefined) {
    throw new SdkConfigError(
      'destination cannot be passed when apiKey is set. Your account uses its active destination from the dashboard - remove destination from this call, or leave apiKey out for anonymous payments',
    );
  }
  const idempotencyKey = readIdempotencyKey(params);
  const canBeRepetition = params.idempotencyKey !== undefined;
  if (!canBeRepetition) assertNotPast(params.quoteExpiry);
  const { chains, anchorOverrides } = context.merchant;
  const { network, adapter, asset } = resolveTerms(params, context.merchant);
  anchorForNewPayment(chains, network, adapter, anchorOverrides.get(network.caip2));
  const { amount, quoteExpiry, kind } = params;
  const expiry = quoteExpiry === undefined ? undefined : toUnixSeconds(quoteExpiry);
  const body: RequestBody = {
    ...toDetails(params),
    network: network.caip2,
    asset: asset.caip19,
    amount: amount === undefined ? undefined : toAtomicAmount(amount).toString(),
    quote_expiry: expiry === undefined ? undefined : toRfc3339UtcSeconds(expiry),
    kind,
  };

  const payment = await postPayment(body, idempotencyKey, { idempotencyKey }, context);
  assertAsAsked(payment, body);
  logWarnings(payment, context);
  return { payment, checkoutUrl: payment.checkout_url };
}

export async function registerPayment(
  params: CreatePaymentParams,
  mint: (destination: string) => Promise<MintedId>,
  context: PaymentsContext,
): Promise<CreatedPayment> {
  const { destination } = params;
  if (typeof destination !== 'string' || destination.trim() === '') {
    throw new SdkConfigError('destination is required when apiKey is not set');
  }
  if (params.idempotencyKey !== undefined) {
    throw new SdkConfigError(
      'idempotencyKey needs an apiKey. Without one, every call creates a new payment id',
    );
  }
  const minted = await mint(destination);
  await refuseBadDestination(params.network, destination, context);
  const body = {
    id: minted.id,
    deposit_address: minted.deposit.address,
    kind: params.kind,
    ...toDetails(params),
  };
  const payment = await postPayment(body, minted.digest, { paymentId: minted.id }, context);
  if (payment.id !== minted.id) {
    throw new DestinationMismatchError('id', 'The API returned another payment than the new one');
  }
  if (params.kind !== undefined && payment.kind !== params.kind) {
    throw new DestinationMismatchError('kind', 'The API returned the payment with another kind');
  }
  logWarnings(payment, context);
  return { payment, checkoutUrl: minted.checkoutUrl };
}

export async function getOrCreateChannel(
  params: GetOrCreateChannelParams,
  context: PaymentsContext,
): Promise<ChannelResult> {
  if (typeof params.referenceId !== 'string' || params.referenceId.trim() === '') {
    throw new SdkConfigError('getOrCreateChannel requires a non-empty referenceId');
  }
  const { chains, anchorOverrides } = context.merchant;
  const { network, adapter, asset } = resolveTerms(params, context.merchant);
  anchorForNewPayment(chains, network, adapter, anchorOverrides.get(network.caip2));
  const body: RequestBody = {
    ...toDetails(params),
    network: network.caip2,
    asset: asset.caip19,
    kind: 'per_customer',
    reuse_channel: true,
  };
  const answer = await context.api.request({
    method: 'POST',
    path: '/v2/payments',
    body,
    canRepeat: true,
  });
  const payment = await verifyPayment(answer, context);
  assertAsAsked(payment, body);
  logWarnings(payment, context);
  return {
    payment,
    checkoutUrl: payment.checkout_url,
    depositAddress: payment.deposit_address,
  };
}

export async function getPayment(id: string, context: PaymentsContext): Promise<Payment> {
  const normalized = id.trim().toLowerCase();
  const digest = digestHex(decodeId(normalized).payload);
  const answer = await context.api.request({
    method: 'GET',
    path: `/v2/payments/${encodeURIComponent(normalized)}`,
  });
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
    context.logger?.warn('Some payments on this page did not pass verification', {
      count: unverified.length,
    });
  }
  return { data, unverified, nextCursor };
}
