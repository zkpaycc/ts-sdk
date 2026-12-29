import type { DecodedId, DestinationCheck } from '@zkpay/core';
import { createApiClient } from './api/client.js';
import type { Payment, PayerPayment } from './api/types.js';
import { findAsset, type AssetInfo } from './assets.js';
import { adapterOn } from './chains.js';
import { parseConfig, type ZkpayConfig } from './config.js';
import { readDeposit, type ReadDepositOptions, type ReadDepositResult } from './deposits.js';
import { checkDestination } from './destination-check.js';
import { walletOn } from './destinations.js';
import { DestinationMismatchError, SdkConfigError, WebhookVerificationError } from './errors.js';
import type { Merchant } from './merchant.js';
import { resolveNetwork, type NetworkInput } from './networks.js';
import { assertKnownOptions, assertOptions, type OptionNames } from './options.js';
import { assertOwnPayment, resolveOwnId } from './own-ids.js';
import { MINT_OPTIONS, mintOn, type MintParams, type MintedId } from './payment-ids.js';
import {
  getOrCreateChannel,
  getPayment,
  listPayments,
  registerPayment,
  type ChannelResult,
  type CreatePaymentParams,
  type CreatedPayment,
  type GetOrCreateChannelParams,
  type ListPaymentsParams,
  type PaymentPage,
} from './payments.js';
import { assertNotPast } from './quote-expiry.js';
import type { WebhookHeaders } from './webhook/headers.js';
import {
  WEBHOOK_CHECKS,
  verifyDelivery,
  type VerifiedWebhook,
  type WebhookChecks,
} from './webhook/verify.js';

export interface ZkpayClient {
  /**
   * Creates a payment and registers it with zkpay. Every call creates a new one, so save `payment.id`
   * before you show the address.
   */
  createPayment(params: CreatePaymentParams): Promise<CreatedPayment>;
  /** Atomically returns the existing channel for `(network, asset, referenceId)` or creates one. Needs an `apiKey`. */
  getOrCreateChannel(params: GetOrCreateChannelParams): Promise<ChannelResult>;
  /** Takes the id of a payment, or its digest. */
  getPayment(id: string): Promise<Payment>;
  /** Needs an `apiKey`. */
  listPayments(params?: ListPaymentsParams): Promise<PaymentPage>;
  /** Checks that a webhook came from zkpay and is about a payment you created. */
  verifyWebhook(
    rawBody: string | Uint8Array,
    headers: WebhookHeaders,
    checks: WebhookChecks,
  ): Promise<VerifiedWebhook>;
  /** Looks up an asset that zkpay lists, such as for its decimals. */
  getAsset(network: NetworkInput, asset: string): AssetInfo;
  /** Asks the chain whether your destination on this network, or `address`, can take its own coin. */
  checkDestination(network: NetworkInput, address?: string): Promise<DestinationCheck>;
  /** Throws `DestinationMismatchError` unless the id is intact and pays one of your destinations. */
  assertOwnId(id: string): DecodedId;
  /** Reads what a deposit address holds from the chain, not from zkpay. */
  readDeposit(id: string, options?: ReadDepositOptions): Promise<ReadDepositResult>;
  /** Creates a payment id without telling zkpay. Makes no network call. */
  createPaymentId(params: MintParams): Promise<MintedId>;
}

const CREATE_OPTIONS: OptionNames<CreatePaymentParams> = {
  ...MINT_OPTIONS,
  referenceId: true,
  metadata: true,
  redirectUrl: true,
  cancelUrl: true,
  returnOn: true,
  autoRedirectSeconds: true,
  webhookUrl: true,
  kind: true,
};

const CHANNEL_OPTIONS: OptionNames<GetOrCreateChannelParams> = {
  network: true,
  asset: true,
  referenceId: true,
  destination: true,
  redirectUrl: true,
  cancelUrl: true,
  metadata: true,
  webhookUrl: true,
};

function mintFor(
  { chains, wallets, anchorOverrides }: Merchant,
  params: MintParams,
  checkoutOrigin: string,
): Promise<MintedId> {
  assertNotPast(params.quoteExpiry);
  const network = resolveNetwork(chains.registry, params.network);
  return mintOn(chains, params, {
    destination: walletOn(wallets, network),
    checkoutOrigin,
    anchor: anchorOverrides.get(network.caip2),
  });
}

/** A webhook has its own error codes for what `assertOwnPayment` finds. */
async function checkWebhookPayment(
  payment: PayerPayment,
  merchant: Merchant,
): Promise<DecodedId> {
  try {
    return await assertOwnPayment(payment, merchant);
  } catch (err: unknown) {
    if (!(err instanceof DestinationMismatchError)) throw err;
    const { field } = err;
    throw field === 'destination' || field === 'family'
      ? new WebhookVerificationError('destination_not_pinned', 'The payment pays none of your wallets')
      : new WebhookVerificationError('body_mismatch', `The ${field} of the payment is wrong`);
  }
}

export function createZkpay(config: ZkpayConfig): ZkpayClient {
  const { merchant, api: apiOptions, checkoutOrigin, webhookSigners } = parseConfig(config);
  const { chains } = merchant;
  const { registry } = chains;
  const { logger } = apiOptions;
  const context = { api: createApiClient(apiOptions), merchant, checkoutOrigin, logger };

  return {
    async createPayment(params) {
      assertOptions('createPayment', params, CREATE_OPTIONS);
      return registerPayment(params, () => mintFor(merchant, params, checkoutOrigin), context);
    },
    async getOrCreateChannel(params) {
      if (apiOptions.apiKey === undefined) {
        throw new SdkConfigError('getOrCreateChannel needs an apiKey');
      }
      assertOptions('getOrCreateChannel', params, CHANNEL_OPTIONS);
      return getOrCreateChannel(params, context);
    },
    getPayment: (id) => getPayment(id, context),
    async listPayments(params = {}) {
      if (apiOptions.apiKey === undefined) throw new SdkConfigError('listPayments needs an apiKey');
      assertKnownOptions('listPayments', params, { cursor: true, limit: true });
      return listPayments(params, context);
    },
    async verifyWebhook(rawBody, headers, checks) {
      assertOptions('verifyWebhook', checks, WEBHOOK_CHECKS);
      return verifyDelivery(rawBody, headers, checks, {
        signers: webhookSigners,
        registry,
        checkPayment: (payment) => checkWebhookPayment(payment, merchant),
      });
    },
    getAsset(networkInput, asset) {
      const network = resolveNetwork(registry, networkInput);
      return findAsset(asset, network, registry, adapterOn(chains, network));
    },
    checkDestination: (network, address) => checkDestination(merchant, network, address),
    assertOwnId: (id) => resolveOwnId(id, merchant).decoded,
    readDeposit: (id, options) => readDeposit(merchant, id, options),
    async createPaymentId(params) {
      assertOptions('createPaymentId', params, MINT_OPTIONS);
      return mintFor(merchant, params, checkoutOrigin);
    },
  };
}
