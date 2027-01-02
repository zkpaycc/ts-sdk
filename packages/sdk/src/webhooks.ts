import { formatChainAddress } from '@zkpay/chains/addresses';
import {
  IdError,
  decodeId,
  familyNameByCode,
  type AnyFamilyAdapter,
  type DecodedId,
} from '@zkpay/core';
import { assertOptions, type OptionNames } from '@zkpay/core/adapter-internal';
import {
  bundledRegistry,
  createRegistryClient,
  type RegistryClient,
  type Snapshot,
} from '@zkpay/registry';
import type { PayerPayment } from './api/types.js';
import { WebhookVerificationError } from './errors.js';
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
  /** Replaces the built-in signers. For tests, or a zkpay you host yourself. */
  readonly signers?: readonly string[];
  readonly environment?: string;
  readonly snapshot?: Snapshot;
  readonly adapters?: readonly AnyFamilyAdapter[];
}

const OPTIONS: OptionNames<VerifyWebhookOptions> = {
  ...WEBHOOK_CHECKS,
  signers: true,
  environment: true,
  snapshot: true,
  adapters: true,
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
  registry: RegistryClient,
  adapters?: readonly AnyFamilyAdapter[],
): DecodedId {
  const decoded = decodePaymentId(payment.id);
  const { family: code, networkRef } = decoded.fields;
  const custom = adapters?.find((adapter) => adapter.code === code);
  const family = custom?.family ?? familyNameByCode(code) ?? '';
  const formatAddress =
    custom !== undefined
      ? (bytes: Uint8Array) => custom.formatAddress(bytes, networkRef)
      : (bytes: Uint8Array) => {
          const formatted = formatChainAddress(family, bytes);
          if (formatted === undefined) {
            throw new WebhookVerificationError(
              'body_mismatch',
              `This version of @zkpay/sdk cannot check payments on ${family}. Update it to the latest version.`,
            );
          }
          return formatted;
        };
  if (custom === undefined && formatChainAddress(family, decoded.fields.anchor) === undefined) {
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
  const { signers, environment, snapshot, adapters } = options;
  const registry = snapshot === undefined ? bundledRegistry : createRegistryClient(snapshot);
  return verifyDelivery(rawBody, headers, options, {
    registry,
    adapters,
    signers: signers === undefined ? pinnedSigners(environment) : parseSigners(signers, 'signers'),
    checkPayment: (payment) => checkPayment(payment, registry, adapters),
  });
}
