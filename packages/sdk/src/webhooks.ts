import { IdError, decodeId, familyNameByCode, type DecodedId } from '@zkpay/core';
import { bytesEqual } from '@zkpay/core/bytes';
import {
  createRegistryClient,
  getSnapshot,
  type RegistryClient,
  type Snapshot,
} from '@zkpay/registry';
import type { WebhookPayment } from './api/types.js';
import { WebhookVerificationError } from './errors.js';
import { formatEip55Address } from './evm/address.js';
import { assertOptions, type OptionNames } from './options.js';
import { findMismatch } from './payment-check.js';
import { formatSolanaAddress } from './solana/address.js';
import { formatSuiAddress } from './sui/address.js';
import type { WebhookHeaders } from './webhook/headers.js';
import { parseSigners, pinnedSigners } from './webhook/signers.js';
import {
  WEBHOOK_CHECKS,
  verifyDelivery,
  type VerifiedWebhook,
  type WebhookChecks,
} from './webhook/verify.js';

export type { WebhookPayment } from './api/types.js';
export { WebhookVerificationError, type WebhookVerificationErrorCode } from './errors.js';
export type { WebhookEvent } from './webhook/event.js';
export type { VerifyWebhookExpectedTerms } from './webhook/expected-terms.js';
export type { WebhookHeaders } from './webhook/headers.js';
export type { VerifiedWebhook, WebhookChecks } from './webhook/verify.js';

export interface VerifyWebhookOptions extends WebhookChecks {
  /** The raw bytes of your wallets, by chain family: `eip155`, `solana` and `sui`. */
  readonly pinnedDestinations: Readonly<Record<string, Uint8Array | readonly Uint8Array[]>>;
  /** Replaces the signers this package ships with, for tests or a relay you host. */
  readonly signers?: readonly string[];
  /** Which of the shipped signers to accept. Defaults to `'production'`. */
  readonly environment?: string;
  /** The registry that names networks and assets, for local chains. It never adds a signer. */
  readonly snapshot?: Snapshot;
}

const OPTIONS: OptionNames<VerifyWebhookOptions> = {
  ...WEBHOOK_CHECKS,
  pinnedDestinations: true,
  signers: true,
  environment: true,
  snapshot: true,
};

const FORMAT_ADDRESS: Readonly<Record<string, (address: Uint8Array) => string>> = {
  eip155: formatEip55Address,
  solana: formatSolanaAddress,
  sui: formatSuiAddress,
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
  payment: WebhookPayment,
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
  const formatAddress = FORMAT_ADDRESS[family];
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

/**
 * Checks that a webhook came from zkpay and is about a payment of yours. It loads no chain adapter, so
 * unlike `verifyWebhook` of `createZkpay` it does not check `deposit_address`.
 */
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
