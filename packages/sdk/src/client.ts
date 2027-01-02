import type { AssetMetadata, DecodedId } from '@zkpay/core';
import { assertKnownOptions, assertOptions, type OptionNames } from '@zkpay/core/adapter-internal';
import { hexToBytes } from '@zkpay/core/bytes';
import { createApiClient } from './api/client.js';
import type { Payment, PayerPayment } from './api/types.js';
import { findAsset, resolveAsset, type AssetInfo, type AssetInput } from './assets.js';
import { adapterOn } from './chains.js';
import { parseConfig, type ZkpayConfig } from './config.js';
import { readDeposit, type ReadDepositOptions, type ReadDepositResult } from './deposits.js';
import { validateDestinationOn, type ValidateDestinationResult } from './destination-check.js';
import { DestinationMismatchError, SdkConfigError, WebhookVerificationError } from './errors.js';
import { inspectPaymentIdOn, type InspectedPaymentId } from './inspect.js';
import type { Merchant } from './merchant.js';
import { resolveNetwork, type NetworkInput } from './networks.js';
import { assertOwnId, assertValidPayment } from './own-ids.js';
import { MINT_OPTIONS, mintOn, type MintParams, type MintedId } from './payment-ids.js';
import {
  createPaymentWithTerms,
  getOrCreateChannel,
  getPayment,
  listPayments,
  registerPayment,
  type ChannelResult,
  type CreatePaymentIdParams,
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
   * Every call without an `idempotencyKey` creates a new payment, so save `payment.id` before you
   * show the address.
   */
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
  inspectAsset(network: NetworkInput, asset: AssetInput): Promise<AssetMetadata | null>;
  inspectPaymentId(id: string): Promise<InspectedPaymentId>;
  validateDestination(
    networks: NetworkInput | readonly NetworkInput[],
    address: string,
  ): Promise<ValidateDestinationResult>;
  assertOwnId(id: string, expectedDestination: string): DecodedId;
  /** Asks your own RPC only if you set it in `rpcs`. Do that before you ship on the answer. */
  readDeposit(id: string, options?: ReadDepositOptions): Promise<ReadDepositResult>;
  createPaymentId(params: CreatePaymentIdParams): Promise<MintedId>;
}

const CREATE_OPTIONS: OptionNames<CreatePaymentParams> = {
  ...MINT_OPTIONS,
  destination: true,
  referenceId: true,
  metadata: true,
  redirectUrl: true,
  cancelUrl: true,
  returnOn: true,
  autoRedirectSeconds: true,
  webhookUrl: true,
  kind: true,
  idempotencyKey: true,
};

const CREATE_ID_OPTIONS: OptionNames<CreatePaymentIdParams> = {
  ...MINT_OPTIONS,
  destination: true,
};

const CHANNEL_OPTIONS: OptionNames<GetOrCreateChannelParams> = {
  network: true,
  asset: true,
  referenceId: true,
  redirectUrl: true,
  cancelUrl: true,
  metadata: true,
  webhookUrl: true,
};

function mintFor(
  { chains, anchorOverrides }: Merchant,
  params: MintParams,
  destination: string,
  checkoutOrigin: string,
): Promise<MintedId> {
  assertNotPast(params.quoteExpiry);
  const network = resolveNetwork(chains.registry, params.network);
  return mintOn(chains, params, {
    destination,
    checkoutOrigin,
    anchor: anchorOverrides.get(network.caip2),
  });
}

async function checkWebhookPayment(
  payment: PayerPayment,
  merchant: Merchant,
): Promise<DecodedId> {
  try {
    return await assertValidPayment(payment, merchant);
  } catch (err: unknown) {
    if (!(err instanceof DestinationMismatchError)) throw err;
    throw new WebhookVerificationError('body_mismatch', `The ${err.field} of the payment is wrong`);
  }
}

export function createZkpay(config: ZkpayConfig = {}): ZkpayClient {
  const { merchant, api: apiOptions, checkoutOrigin, webhookSigners } = parseConfig(config);
  const { chains, readers } = merchant;
  const { registry } = chains;
  const { logger } = apiOptions;
  const context = { api: createApiClient(apiOptions), merchant, checkoutOrigin, logger };

  return {
    async createPayment(params) {
      assertOptions('createPayment', params, CREATE_OPTIONS);
      if (apiOptions.apiKey !== undefined) {
        return createPaymentWithTerms(params, context);
      }
      return registerPayment(
        params,
        (destination) => mintFor(merchant, params, destination, checkoutOrigin),
        context,
      );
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
    async inspectAsset(networkInput, assetInput) {
      const network = resolveNetwork(registry, networkInput);
      const adapter = adapterOn(chains, network);
      const assetRef = resolveAsset(assetInput, network, registry, adapter);
      const reader = readers.readerOn(network, adapter);
      if (adapter.inspectAsset !== undefined && reader !== undefined) {
        const inspected = await adapter.inspectAsset(assetRef, reader);
        if (inspected !== null) return inspected;
      }
      const listed = registry.getAsset(assetRef.caip19);
      if (listed === undefined) return null;
      return {
        caip19: listed.id,
        standard: listed.standard,
        decimals: listed.decimals,
        symbol: listed.symbol,
        name: listed.name,
      };
    },
    inspectPaymentId: (id) => inspectPaymentIdOn(chains, id, checkoutOrigin),
    validateDestination: (networks, address) => validateDestinationOn(merchant, networks, address),
    assertOwnId: (id, expectedDestination) => assertOwnId(id, expectedDestination, merchant),
    readDeposit: (id, options) => readDeposit(merchant, id, options),
    async createPaymentId(params) {
      assertOptions('createPaymentId', params, CREATE_ID_OPTIONS);
      const { destination, ...mintParams } = params;
      if (typeof destination !== 'string' || destination.trim() === '') {
        throw new SdkConfigError('createPaymentId requires a non-empty destination');
      }
      // Validate shape right away using the resolved network ref when available.
      const network = resolveNetwork(registry, mintParams.network);
      adapterOn(chains, network).parseAddress(destination, hexToBytes(network.networkRef));
      return mintFor(merchant, mintParams, destination, checkoutOrigin);
    },
  };
}
