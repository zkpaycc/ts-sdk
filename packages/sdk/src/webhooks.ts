import { IdError, decodeId, familyNameByCode, type DecodedId } from '@zkpay/core';
import { bytesEqual } from '@zkpay/core/bytes';
import {
  createRegistryClient,
  getSnapshot,
  type RegistryClient,
  type Snapshot,
} from '@zkpay/registry';
import { addressFormatOf } from './address-format.js';
import type { PayerPayment } from './api/types.js';
import { WebhookVerificationError } from './errors.js';
import { assertOptions, type OptionNames } from './options.js';
import { findMismatch } from './payment-check.js';
import type { WebhookHeaders } from './webhook/headers.js';
import { parseSigners, pinnedSigners } from './webhook/signers.js';
import {
  WEBHOOK_CHECKS,
  verifyDelivery,
  type VerifiedWebhook,
  type WebhookChecks,
} from './webhook/verify.js';

export type { PayerPayment } from './api/types.js';
export { WebhookVerificationError, type WebhookVerificationErrorCode } from './errors.js';
export type { WebhookEvent } from './webhook/event.js';
export type { VerifyWebhookExpectedTerms } from './webhook/expected-terms.js';
export type { WebhookHeaders } from './webhook/headers.js';
export type { VerifiedWebhook, WebhookChecks } from './webhook/verify.js';

export interface VerifyWebhookOptions extends WebhookChecks {
  /** Raw address bytes by chain family: `eip155`, `solana` or `sui`. */
  readonly pinnedDestinations: Readonly<Record<string, Uint8Array | readonly Uint8Array[]>>;
  /** Replaces the built-in signers. For tests, or a zkpay you host yourself. */
  readonly signers?: readonly string[];
  readonly environment?: string;
  readonly snapshot?: Snapshot;
}

const OPTIONS: OptionNames<VerifyWebhookOptions> = {
  ...WEBHOOK_CHECKS,
  pinnedDestinations: true,
  signers: true,
  environment: true,
  snapshot: true,
};

function decodePaymentId(id: string): DecodedId {
  try {
    return decodeId(id);
  } catch (err: unknown) {
    if (!(err instanceof IdError)) throw err;
    throw new WebhookVerificationError('body_mismatch', `Not a payment id: ${err.message}`);
  }
}

function checkPayment(
  payment: PayerPayment,
  pinned: VerifyWebhookOptions['pinnedDestinations'],
  registry: RegistryClient,
): DecodedId {
  const decoded = decodePaymentId(payment.id);
  const { destination } = decoded.fields;
  const family = familyNameByCode(decoded.fields.family) ?? '';
  const wallets = Object.hasOwn(pinned, family) ? (pinned[family] ?? []) : [];
  const isPinned = (wallets instanceof Uint8Array ? [wallets] : wallets).some((wallet) =>
    bytesEqual(wallet, destination),
  );
  if (!isPinned) {
    throw new WebhookVerificationError(
      'destination_not_pinned',
      `The payment does not pay a wallet in pinnedDestinations.${family}`,
    );
  }
  const formatAddress = addressFormatOf(family);
  if (formatAddress === undefined) {
    throw new WebhookVerificationError(
      'body_mismatch',
      `This version of @zkpay/sdk cannot check payments on ${family}. Update it to the latest version.`,
    );
  }
  const field = findMismatch(payment, decoded, { family, registry, formatAddress });
  if (field !== undefined) {
    throw new WebhookVerificationError(
      'body_mismatch',
      `The payment's ${field} disagrees with its own id`,
    );
  }
  return decoded;
}

/** Does not check `deposit_address`. `verifyWebhook` of `createZkpay` does. */
export async function verifyWebhook(
  rawBody: string | Uint8Array,
  headers: WebhookHeaders,
  options: VerifyWebhookOptions,
): Promise<VerifiedWebhook> {
  assertOptions('verifyWebhook', options, OPTIONS);
  const { signers, environment, snapshot = getSnapshot(), pinnedDestinations } = options;
  const registry = createRegistryClient(snapshot);
  return verifyDelivery(rawBody, headers, options, {
    registry,
    signers: signers === undefined ? pinnedSigners(environment) : parseSigners(signers, 'signers'),
    checkPayment: (payment) => checkPayment(payment, pinnedDestinations, registry),
  });
}
