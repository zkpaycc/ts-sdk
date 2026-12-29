import { UnsupportedAnchorError, type AnyFamilyAdapter, type VerifiedAnchor } from '@zkpay/core';
import { bytesEqual, hexToBytes } from '@zkpay/core/bytes';
import { DEFAULT_ENDPOINTS, type Network, type Snapshot } from '@zkpay/registry';
import type { ApiClientOptions, SdkLogger } from './api/client.js';
import { parseByNetwork, type ByNetwork } from './by-network.js';
import { DEFAULT_LAUNCH_ADAPTERS, createChains } from './chains.js';
import { parseDestinations, type Destination, type Destinations } from './destinations.js';
import { SdkConfigError } from './errors.js';
import type { Merchant } from './merchant.js';
import { assertOptions, type OptionNames } from './options.js';
import { DEFAULT_CHECKOUT_ORIGIN } from './payment-ids.js';
import { createChainReaders, type RpcSource } from './readers.js';
import { parseBaseUrl } from './urls.js';
import { parseSigners, pinnedSigners, type WebhookSigners } from './webhook/signers.js';

export interface ZkpayOptions {
  /** Without one, payments work but show in no account. */
  readonly apiKey?: string;
  readonly rpcs?: ByNetwork<RpcSource>;
  readonly baseUrl?: string;
  readonly checkoutOrigin?: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
  readonly logger?: SdkLogger;
  readonly snapshot?: Snapshot;
  readonly anchorOverrides?: ByNetwork<VerifiedAnchor>;
  /** Replaces the built-in signers. For tests, or a zkpay you host yourself. */
  readonly webhookSigners?: readonly string[];
  readonly webhookEnvironment?: string;
}

interface DestinationsConfig {
  /**
   * Use a cold wallet or a multisig, not the wallet you sign in to the dashboard with. An exchange
   * deposit address works only if the exchange needs no memo or tag.
   */
  readonly destinations: Destinations;
  readonly adapters?: never;
}

interface CustomChainsConfig {
  readonly destinations: Destinations & Readonly<Record<string, Destination | undefined>>;
  readonly adapters: readonly AnyFamilyAdapter[];
}

export type ZkpayConfig = ZkpayOptions & (DestinationsConfig | CustomChainsConfig);

export interface ClientSettings {
  readonly merchant: Merchant;
  readonly api: ApiClientOptions;
  readonly checkoutOrigin: string;
  readonly webhookSigners: WebhookSigners;
}

const DEFAULT_API_URL = DEFAULT_ENDPOINTS.api;
const DEFAULT_TIMEOUT_MS = 10_000;

const CONFIG_OPTIONS: OptionNames<ZkpayConfig> = {
  destinations: true,
  apiKey: true,
  rpcs: true,
  timeoutMs: true,
  fetch: true,
  logger: true,
  baseUrl: true,
  checkoutOrigin: true,
  webhookSigners: true,
  webhookEnvironment: true,
  snapshot: true,
  anchorOverrides: true,
  adapters: true,
};

function mergeAdapters(extra: readonly AnyFamilyAdapter[]): readonly AnyFamilyAdapter[] {
  const byCode = new Map([...DEFAULT_LAUNCH_ADAPTERS, ...extra].map((adapter) => [adapter.code, adapter]));
  return [...byCode.values()];
}

function assertFits(anchor: VerifiedAnchor, network: Network): VerifiedAnchor {
  const isSameNetwork = bytesEqual(anchor.network, hexToBytes(network.networkRef));
  if (anchor.family === network.family && isSameNetwork) return anchor;
  throw new UnsupportedAnchorError(
    `The anchor override for ${network.name} belongs to another network`,
    'network-mismatch',
  );
}

function toMerchant({ destinations, adapters = [], ...config }: ZkpayConfig): Merchant {
  const chains = createChains(config.snapshot, mergeAdapters(adapters));
  const families = new Set(adapters.map(({ family }) => family));
  const { registry } = chains;
  return {
    chains,
    wallets: parseDestinations(destinations, chains.adapters, families),
    anchorOverrides: parseByNetwork('anchorOverrides', config.anchorOverrides, registry, assertFits),
    readers: createChainReaders(config.rpcs, registry),
  };
}

function toApiOptions(config: ZkpayConfig): ApiClientOptions {
  const { apiKey, baseUrl = DEFAULT_API_URL, timeoutMs = DEFAULT_TIMEOUT_MS } = config;
  if (apiKey === '') {
    throw new SdkConfigError('apiKey is empty. Leave it out to create payments without an account');
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new SdkConfigError('timeoutMs must be a number above 0');
  }
  const { fetch, logger } = config;
  return { apiKey, baseUrl: parseBaseUrl('baseUrl', baseUrl), timeoutMs, fetch, logger };
}

export function parseConfig(config: ZkpayConfig): ClientSettings {
  assertOptions('createZkpay', config, CONFIG_OPTIONS);
  const { checkoutOrigin = DEFAULT_CHECKOUT_ORIGIN, webhookSigners, webhookEnvironment } = config;
  return {
    merchant: toMerchant(config),
    api: toApiOptions(config),
    checkoutOrigin: parseBaseUrl('checkoutOrigin', checkoutOrigin),
    webhookSigners:
      webhookSigners === undefined
        ? pinnedSigners(webhookEnvironment)
        : parseSigners(webhookSigners, 'webhookSigners'),
  };
}
