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
  /** Every call creates a new payment, so save `payment.id` before you show the address. */
  createPayment(params: CreatePaymentParams): Promise<CreatedPayment>;
  /** Needs an `apiKey`. */
  getOrCreateChannel(params: GetOrCreateChannelParams): Promise<ChannelResult>;
  getPayment(id: string): Promise<Payment>;
  /** Needs an `apiKey`. */
  listPayments(params?: ListPaymentsParams): Promise<PaymentPage>;
  /** The event can also be `payment.seen` or `payment.partial`. Check `type` before you ship. */
  verifyWebhook(
    rawBody: string | Uint8Array,
    headers: WebhookHeaders,
    checks: WebhookChecks,
  ): Promise<VerifiedWebhook>;
  getAsset(network: NetworkInput, asset: string): AssetInfo;
  checkDestination(network: NetworkInput, address?: string): Promise<DestinationCheck>;
  assertOwnId(id: string): DecodedId;
  /** Asks your own RPC only if you set it in `rpcs`. Do that before you ship on the answer. */
  readDeposit(id: string, options?: ReadDepositOptions): Promise<ReadDepositResult>;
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
