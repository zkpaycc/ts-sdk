import type { DecodedId } from '@zkpay/core';
import { utf8ToBytes } from '@zkpay/core/bytes';
import type { RegistryClient } from '@zkpay/registry';
import type { WebhookPayment } from '../api/types.js';
import { SdkConfigError, WebhookVerificationError } from '../errors.js';
import type { OptionNames } from '../options.js';
import { parseEvent, type WebhookEvent } from './event.js';
import { assertExpectedTerms, type VerifyWebhookExpectedTerms } from './expected-terms.js';
import { readDeliveryHeaders, type WebhookHeaders } from './headers.js';
import { recoverSigner, webhookDigest } from './signature.js';
import type { WebhookSigners } from './signers.js';

export interface WebhookChecks {
  /**
   * Required for `payment.*` events. Return exactly `true`, and only for a payment id that you saved
   * when you created the payment. Anyone can create a payment to your wallet, so the signature is not
   * enough.
   */
  readonly isMyPayment?: (paymentId: string) => boolean | Promise<boolean>;
  /**
   * Your account id. Required for events without a payment: `webhook.ping`, which zkpay sends when you
   * add the endpoint, and `destination.changed`.
   */
  readonly expectedMerchantId?: string;
  /** What your own record says about the payment. */
  readonly expected?: VerifyWebhookExpectedTerms;
  /** How old a webhook can be. Defaults to 300. */
  readonly maxAgeSeconds?: number;
  /** The time to compare with, for tests. */
  readonly nowSeconds?: number;
}

export interface VerifiedWebhook {
  readonly event: WebhookEvent;
  /** The same for every delivery of an event, so use it to drop the ones you handled already. */
  readonly webhookId: string;
  readonly timestamp: number;
  readonly signer: string;
  /** For `payment.*` events. */
  readonly decodedId?: DecodedId;
}

export interface WebhookVerifier {
  readonly signers: WebhookSigners;
  readonly registry: RegistryClient;
  /** Throws unless the payment is one to the merchant's wallets and agrees with its own id. */
  readonly checkPayment: (payment: WebhookPayment) => DecodedId | Promise<DecodedId>;
}

export const WEBHOOK_CHECKS: OptionNames<WebhookChecks> = {
  isMyPayment: true,
  expectedMerchantId: true,
  expected: true,
  maxAgeSeconds: true,
  nowSeconds: true,
};

const DEFAULT_MAX_AGE_SECONDS = 300;
const SIGNATURE_SCHEME = 'eip712v1';

function toBytes(rawBody: string | Uint8Array): Uint8Array {
  if (typeof rawBody === 'string') return utf8ToBytes(rawBody);
  if ((rawBody as unknown) instanceof Uint8Array) return rawBody;
  throw new SdkConfigError('rawBody must be the exact text or bytes you received, not a parsed object');
}

function assertFresh(
  timestamp: number,
  {
    maxAgeSeconds = DEFAULT_MAX_AGE_SECONDS,
    nowSeconds = Math.floor(Date.now() / 1000),
  }: WebhookChecks,
): void {
  if (!Number.isFinite(maxAgeSeconds) || maxAgeSeconds < 0 || !Number.isFinite(nowSeconds)) {
    throw new SdkConfigError('maxAgeSeconds and nowSeconds must be numbers of seconds');
  }
  if (Math.abs(nowSeconds - timestamp) > maxAgeSeconds) {
    throw new WebhookVerificationError(
      'stale_timestamp',
      `The webhook is more than ${String(maxAgeSeconds)} seconds away from now`,
    );
  }
}

/** The header can hold several signatures, so that zkpay can change its key without a gap. */
function findSigner(header: string, digest: Uint8Array, signers: WebhookSigners): string {
  for (const entry of header.split(/\s+/)) {
    const [scheme, , signature, ...rest] = entry.split(',');
    if (scheme !== SIGNATURE_SCHEME || signature === undefined || rest.length > 0) continue;
    const signer = recoverSigner(digest, signature);
    if (signer !== undefined && signers.has(signer)) return signer;
  }
  throw new WebhookVerificationError('bad_signature', 'No zkpay key signed this webhook');
}

async function requireOwnPayment(
  payment: WebhookPayment | undefined,
  { isMyPayment }: WebhookChecks,
): Promise<WebhookPayment> {
  if (typeof payment?.id !== 'string') {
    throw new WebhookVerificationError('payment_id_mismatch', 'The event has no payment id');
  }
  if (isMyPayment === undefined) {
    throw new WebhookVerificationError(
      'payment_id_mismatch',
      'verifyWebhook needs isMyPayment for payment events',
    );
  }
  const isMine: unknown = await isMyPayment(payment.id);
  if (isMine !== true) {
    throw new WebhookVerificationError(
      'payment_id_mismatch',
      'isMyPayment did not return true for the payment',
    );
  }
  return payment;
}

function assertOwnAccount(merchantId: unknown, { expectedMerchantId }: WebhookChecks): void {
  if (typeof merchantId !== 'string' || merchantId !== expectedMerchantId) {
    throw new WebhookVerificationError(
      'merchant_mismatch',
      'The event is not about the account in expectedMerchantId',
    );
  }
}

/** Runs every check in the order that the error codes are documented in. */
export async function verifyDelivery(
  rawBody: string | Uint8Array,
  headers: WebhookHeaders,
  checks: WebhookChecks,
  { signers, registry, checkPayment }: WebhookVerifier,
): Promise<VerifiedWebhook> {
  const body = toBytes(rawBody);
  const { id: webhookId, timestamp, signature } = readDeliveryHeaders(headers);
  assertFresh(timestamp, checks);
  const signer = findSigner(signature, webhookDigest(webhookId, timestamp, body), signers);
  const event = parseEvent(body, webhookId);
  const verified = { event, webhookId, timestamp, signer };

  if (!event.type.startsWith('payment.')) {
    assertOwnAccount(event.data.merchant_id, checks);
    return verified;
  }
  const payment = await requireOwnPayment(event.data.payment, checks);
  const decodedId = await checkPayment(payment);
  if (checks.expected !== undefined) assertExpectedTerms(payment, checks.expected, registry);
  return { ...verified, decodedId };
}
