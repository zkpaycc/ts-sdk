import { ZkpayError, decodeId, digestHex } from '@zkpay/core';
import { toAtomicAmount } from './amounts.js';
import { anchorForNewPayment } from './anchors.js';
import { isTemporary, type ApiClient, type SdkLogger } from './api/client.js';
import type { ListPaymentsResponse, Payment, RegisterPaymentRequest } from './api/types.js';
import { resolveAsset } from './assets.js';
import { adapterOn } from './chains.js';
import { checkDestination } from './destination-check.js';
import {
  DestinationMismatchError,
  DestinationRefusedError,
  SdkConfigError,
  TransportError,
} from './errors.js';
import type { Merchant } from './merchant.js';
import { resolveNetwork } from './networks.js';
import { assertValidPayment } from './own-ids.js';
import { isSameId } from './payment-check.js';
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

function toRfc3339UtcSeconds(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace('.000Z', 'Z');
}

async function verifyPayment(
  answer: unknown,
  { merchant, checkoutOrigin }: PaymentsContext,
): Promise<Payment> {
  const payment = asPayment(answer);
  await assertValidPayment(payment, merchant);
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
  network: CreatePaymentParams['network'],
  address: string,
  { merchant, logger }: PaymentsContext,
): Promise<void> {
  const { chains, readers } = merchant;
  if (!readers.isConfigured(resolveNetwork(chains.registry, network))) return;
  const check = await checkDestination(merchant, network, address);
  if (check.status === 'refused') throw new DestinationRefusedError(network, check.code);
  if (check.status === 'unchecked') {
    const reason = check.cause instanceof Error ? check.cause.message : check.reason;
    logger?.warn('Your RPC could not check the destination', { network, reason });
  }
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
  const { chains, anchorOverrides } = context.merchant;
  assertNotPast(params.quoteExpiry);
  const network = resolveNetwork(chains.registry, params.network);
  const adapter = adapterOn(chains, network);
  if (anchorOverrides.get(network.caip2) === undefined) {
    anchorForNewPayment(chains, network, adapter);
  }
  const asset = resolveAsset(params.asset, network, chains.registry, adapter);
  const expectedAmount =
    params.amount === undefined ? null : toAtomicAmount(params.amount).toString();
  const expirySeconds =
    params.quoteExpiry === undefined ? undefined : toUnixSeconds(params.quoteExpiry);

  const answer = await context.api.request({
    method: 'POST',
    path: '/v2/payments',
    body: {
      network: network.caip2,
      asset: asset.caip19,
      ...(expectedAmount === null ? {} : { amount: expectedAmount }),
      ...(expirySeconds === undefined ? {} : { quote_expiry: toRfc3339UtcSeconds(expirySeconds) }),
      ...(params.kind === undefined ? {} : { kind: params.kind }),
      ...(params.metadata === undefined ? {} : { metadata: params.metadata }),
      ...(params.referenceId === undefined ? {} : { reference_id: params.referenceId }),
      ...(params.redirectUrl === undefined ? {} : { redirect_url: params.redirectUrl }),
      ...(params.cancelUrl === undefined ? {} : { cancel_url: params.cancelUrl }),
      ...(params.returnOn === undefined ? {} : { return_on: params.returnOn }),
      ...(params.autoRedirectSeconds === undefined
        ? {}
        : { auto_redirect_seconds: params.autoRedirectSeconds }),
      ...(params.webhookUrl === undefined ? {} : { webhook_url: params.webhookUrl }),
    },
    idempotencyKey: globalThis.crypto.randomUUID(),
  });
  const payment = await verifyPayment(answer, context);
  if (payment.network !== network.caip2) {
    throw new DestinationMismatchError('network', 'The API returned a payment on another network');
  }
  if (!isSameId(payment.asset, asset.caip19)) {
    throw new DestinationMismatchError('asset', 'The API returned a payment for another asset');
  }
  if (payment.amount !== expectedAmount) {
    throw new DestinationMismatchError('amount', 'The API returned a payment with another amount');
  }
  if (expirySeconds !== undefined) {
    const actualExpiry =
      payment.quote_expiry === null ? Number.NaN : Math.floor(Date.parse(payment.quote_expiry) / 1000);
    if (actualExpiry !== expirySeconds) {
      throw new DestinationMismatchError(
        'quote_expiry',
        'The API returned a payment with another quote_expiry',
      );
    }
  }
  for (const { code, message } of payment.warnings ?? []) context.logger?.warn(message, { code });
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
  const { api, logger } = context;
  const minted = await mint(destination);
  await refuseBadDestination(params.network, destination, context);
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
  const { chains } = context.merchant;
  const network = resolveNetwork(chains.registry, params.network);
  const adapter = adapterOn(chains, network);
  const asset = resolveAsset(params.asset, network, chains.registry, adapter);
  const answer = await context.api.request({
    method: 'POST',
    path: '/v2/payments',
    body: {
      network: network.caip2,
      asset: asset.caip19,
      kind: 'per_customer',
      reuse_channel: true,
      reference_id: params.referenceId,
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
  if (!isSameId(payment.asset, asset.caip19)) {
    throw new DestinationMismatchError('asset', 'The API returned a channel for another asset');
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
    context.logger?.warn('Some payments on this page did not pass verification', {
      count: unverified.length,
    });
  }
  return { data, unverified, nextCursor };
}
