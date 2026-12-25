import { UnsupportedAnchorError, type AnyFamilyAdapter, type VerifiedAnchor } from '@zkpay/core';
import { bytesEqual, hexToBytes } from '@zkpay/core/bytes';
import type { Network, Snapshot } from '@zkpay/registry';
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
  /**
   * A `zk_test_` or `zk_live_` key from the dashboard. Without one, payments are anonymous: they work,
   * but show in no account.
   */
  readonly apiKey?: string;
  /**
   * Your own RPC endpoints, by network. Networks you leave out use public ones for
   * `checkDestination` and `readDeposit`.
   */
  readonly rpcs?: ByNetwork<RpcSource>;
  /** Defaults to `https://api.zkpay.cc`. */
  readonly baseUrl?: string;
  /** Defaults to `https://pay.zkpay.cc`. */
  readonly checkoutOrigin?: string;
  /** Per request to the zkpay API. Defaults to 10,000. */
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
  /** `console` works. Silent when left out. It never gets keys, payloads or webhook bodies. */
  readonly logger?: SdkLogger;
  /** Another registry snapshot, for local chains. */
  readonly snapshot?: Snapshot;
  /** Contracts that are not in the registry, for local chains. */
  readonly anchorOverrides?: ByNetwork<VerifiedAnchor>;
  /** Replaces the built-in webhook signers, for tests or a relay you host. */
  readonly webhookSigners?: readonly string[];
  /** Which built-in webhook signers to accept. Defaults to `'production'`. */
  readonly webhookEnvironment?: string;
}

interface DestinationsConfig {
  /**
   * The wallets that receive your money. Best is a cold wallet or a multisig, never the wallet you
   * sign in to the dashboard with. An exchange deposit address works only if the exchange needs no
   * memo or tag. To change a wallet, give a list with the new one first, so that payments to the old
   * one still count as yours.
   */
  readonly destinations: Destinations;
  readonly adapters?: never;
}

interface CustomChainsConfig {
  /** As usual, plus one entry for each chain in `adapters`, by the adapter's family name. */
  readonly destinations: Destinations & Readonly<Record<string, Destination | undefined>>;
  /** Adapters for chains the SDK does not include, or replacements for the ones it does. */
  readonly adapters: readonly AnyFamilyAdapter[];
}

export type ZkpayConfig = ZkpayOptions & (DestinationsConfig | CustomChainsConfig);

export interface ClientSettings {
  readonly merchant: Merchant;
  readonly api: ApiClientOptions;
  readonly checkoutOrigin: string;
  readonly webhookSigners: WebhookSigners;
}

const DEFAULT_API_URL = 'https://api.zkpay.cc';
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

/** Reads the whole config at once, so that a mistake in it fails at startup. */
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
