import { keccak_256 } from '@noble/hashes/sha3.js';
import {
  ZkpayError,
  createAdapterSet,
  decodeId,
  familyNameByCode,
  toCaip19,
  toCaip2,
  type AnchorCheck,
  type AnyFamilyAdapter,
  type AssetRef,
  type Balance,
  type DecodedId,
  type Deposit,
  type DestinationCheck,
  type FamilyReaderMap,
  type VerifiedAnchor,
} from '@zkpay/core';
import {
  SUI_NETWORK_REF_MAP,
  createRegistryClient,
  getSnapshot,
  type Network,
  type Snapshot,
} from '@zkpay/registry';
import { getPublicRpcs } from '@zkpay/registry/public-rpcs';
import { ApiTransport, type SdkLogger } from './api/client.js';
import type {
  CreateOrderRequest,
  ListPaymentsResponse,
  Order,
  Payment,
  RegisterPaymentRequest,
} from './api/types.js';
import { bytesEqual, bytesToHex, hexToBytes } from './bytes.js';
import { destinationKey, parseDestinations, type Destinations } from './destinations.js';
import { DestinationMismatchError, DestinationRefusedError, SdkConfigError } from './errors.js';
import {
  DEFAULT_CHECKOUT_ORIGIN,
  DEFAULT_LAUNCH_ADAPTERS,
  anchorFromRegistry,
  mintId,
  resolveAssetInput,
  type AssetInput,
  type MintParams,
  type MintedId,
} from './mint.js';
import { resolveNetwork, type NetworkInput, type NetworkName } from './networks.js';
import { verifyWebhook, type VerifiedWebhook, type VerifyWebhookOptions } from './webhooks.js';

/** One RPC URL, several to try in order, or a reader from one of the chain adapters. */
export type RpcSource =
  | string
  | readonly string[]
  | FamilyReaderMap[keyof FamilyReaderMap];

/** Values by network name, such as `{ base: ... }`. CAIP-2 ids work as keys too. */
export type ByNetwork<T> = { readonly [N in NetworkName]?: T } & {
  readonly [caip2: `${string}:${string}`]: T;
};

interface DestinationsConfig {
  /**
   * The wallets that receive your money. Best is a cold wallet or a multisig, never the wallet you
   * sign in to the dashboard with.
   */
  readonly destinations: Destinations;
  readonly adapters?: never;
}

interface CustomChainsConfig {
  /** As usual, plus one entry for each chain in `adapters`, by the adapter's family name. */
  readonly destinations: Destinations & Readonly<Record<string, string | undefined>>;
  /** Adapters for chains the SDK does not include, or replacements for the ones it does. */
  readonly adapters: readonly AnyFamilyAdapter[];
}

export type ZkpayConfig = ZkpayOptions & (DestinationsConfig | CustomChainsConfig);

export interface ZkpayOptions {
  /**
   * A `zk_test_` or `zk_live_` key from the dashboard. Without one, payments are anonymous: they work,
   * but show in no account.
   */
  readonly apiKey?: string;
  /**
   * At least 32 bytes that stay on your server. With it, retrying an `orderId` gives the same payment
   * id. Without it every call gives a new one, so save the first.
   */
  readonly orderSecret?: Uint8Array | string;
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
  /** Silent when left out. Never receives keys, payloads or webhook bodies. */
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

export interface PaymentDetails {
  readonly metadata?: Readonly<Record<string, string>>;
  readonly merchantReference?: string;
  /** Where checkout sends the customer afterwards. */
  readonly redirectUrl?: string;
  /** Only without an `apiKey`. With one, add the endpoint in the dashboard. */
  readonly webhookUrl?: string;
}

export interface CreatePaymentParams extends MintParams, PaymentDetails {
  readonly kind?: 'single' | 'reusable' | 'per_customer' | (string & {});
}

export interface CreatedPayment {
  readonly payment: Payment;
  readonly checkoutUrl: string;
}

export type CreateOrderParams = {
  readonly orderId: string;
  readonly label?: string;
} & (
  | (Omit<MintParams, 'network' | 'orderId'> &
      PaymentDetails & {
        /** The same price on each of these networks. */
        readonly networks: readonly NetworkInput[];
      })
  | {
      /** A different asset or amount for each way to pay. */
      readonly options: readonly (Omit<MintParams, 'orderId'> & PaymentDetails)[];
    }
);

export interface CreatedOrder {
  readonly order: Order;
  readonly checkoutUrl: string;
}

export interface ReadDepositResult {
  readonly deposit: Deposit;
  readonly anchor: AnchorCheck;
  readonly balances: readonly Balance[];
}

export interface PaymentPage {
  readonly data: readonly Payment[];
  readonly nextCursor: string | null;
}

export interface ZkpayClient {
  /** Creates one payment and registers it with zkpay. */
  createPayment(params: CreatePaymentParams): Promise<CreatedPayment>;
  /** Creates one payment for each way to pay, and one checkout page that offers them all. */
  createOrder(params: CreateOrderParams): Promise<CreatedOrder>;
  getPayment(id: string): Promise<Payment>;
  /** Needs an `apiKey`. */
  listPayments(params?: { readonly cursor?: string; readonly limit?: number }): Promise<PaymentPage>;
  /** Checks that a webhook came from zkpay and is about a payment you created. */
  verifyWebhook(
    rawBody: string | Uint8Array,
    headers: Headers | Readonly<Record<string, string | string[] | undefined>>,
    opts: Omit<VerifyWebhookOptions, 'pinnedDestinations' | 'signers' | 'environment' | 'snapshot'>,
  ): Promise<VerifiedWebhook>;
  /** Asks the chain whether your destination on this network, or `address`, can take its own coin. */
  checkDestination(network: NetworkInput, address?: string): Promise<DestinationCheck>;
  /** Throws `DestinationMismatchError` unless the id is intact and pays one of your destinations. */
  assertOwnId(id: string): DecodedId;
  /** Reads what a deposit address holds from the chain, not from zkpay. */
  readDeposit(
    id: string,
    opts?: { readonly assets?: readonly AssetInput[] },
  ): Promise<ReadDepositResult>;
  /** Creates a payment id without telling zkpay. Makes no network call. */
  mintId(params: MintParams): Promise<MintedId>;
}

const TEXT_ENCODER = new TextEncoder();
const MAX_ORDER_OPTIONS = 10;

function mergeAdapters(extra: readonly AnyFamilyAdapter[]): readonly AnyFamilyAdapter[] {
  const byCode = new Map(DEFAULT_LAUNCH_ADAPTERS.map((adapter) => [adapter.code, adapter]));
  for (const adapter of extra) {
    byCode.set(adapter.code, adapter);
  }
  return [...byCode.values()];
}

function parseOrderSecret(secret: Uint8Array | string | undefined): Uint8Array | undefined {
  if (secret === undefined) return undefined;
  const bytes = typeof secret === 'string' ? TEXT_ENCODER.encode(secret) : secret.slice();
  if (bytes.length < 32) {
    throw new SdkConfigError('orderSecret must be at least 32 bytes');
  }
  return bytes;
}

function orderPayments(params: CreateOrderParams): readonly CreatePaymentParams[] {
  if ('options' in params) {
    return params.options.map((option) => ({ ...option, orderId: params.orderId }));
  }
  const { networks, ...payment } = params;
  return networks.map((network) => ({ ...payment, network }));
}

function isRpcUrl(source: RpcSource): source is string | readonly string[] {
  return typeof source === 'string' || Array.isArray(source);
}

export function createZkpay(config: ZkpayConfig): ZkpayClient {
  const adapters = mergeAdapters(config.adapters ?? []);
  const adapterSet = createAdapterSet(adapters);
  const snapshot = config.snapshot ?? getSnapshot();
  const registry = createRegistryClient(snapshot);
  const checkoutOrigin = (config.checkoutOrigin ?? DEFAULT_CHECKOUT_ORIGIN).replace(/\/+$/, '');
  const orderSecret = parseOrderSecret(config.orderSecret);
  const destinations = parseDestinations(
    config.destinations,
    adapterSet,
    new Set(config.adapters?.map((adapter) => adapter.family)),
  );
  const rpcs = byNetworkId(config.rpcs);
  const anchorOverrides = byNetworkId(config.anchorOverrides);

  const transport = new ApiTransport({
    ...(config.baseUrl !== undefined ? { baseUrl: config.baseUrl } : {}),
    ...(config.apiKey !== undefined ? { apiKey: config.apiKey } : {}),
    ...(config.timeoutMs !== undefined ? { timeoutMs: config.timeoutMs } : {}),
    ...(config.fetch !== undefined ? { fetch: config.fetch } : {}),
    ...(config.logger !== undefined ? { logger: config.logger } : {}),
  });

  function byNetworkId<T>(values: ByNetwork<T> | undefined): ReadonlyMap<string, T> {
    return new Map(
      Object.entries<T>(values ?? {}).map(([network, value]) => [
        resolveNetwork(registry, network).caip2,
        value,
      ]),
    );
  }

  function adapterFor(net: Network): AnyFamilyAdapter {
    const adapter = adapterSet.getByFamily(net.family);
    if (adapter === undefined) {
      throw new SdkConfigError(`No adapter for ${net.name}`);
    }
    return adapter;
  }

  function destinationOn(net: Network): Uint8Array {
    const destination = destinations.get(net.family);
    if (destination === undefined) {
      throw new SdkConfigError(
        `No destination for ${net.name}. Set destinations.${destinationKey(net.family)} in createZkpay`,
      );
    }
    return destination;
  }

  function readerFor(adapter: AnyFamilyAdapter, networkId: string): unknown {
    const source = rpcs.get(networkId) ?? getPublicRpcs(networkId);
    if (!isRpcUrl(source)) return source;
    return source.length > 0 ? adapter.createReader(source) : undefined;
  }

  function assertOwnId(idText: string): DecodedId {
    let decoded: DecodedId;
    try {
      decoded = decodeId(idText);
    } catch (err) {
      throw new DestinationMismatchError(
        'id',
        `Returned payment id failed strict v2 decodeId: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const familyName = familyNameByCode(decoded.fields.family);
    if (familyName === undefined) {
      throw new DestinationMismatchError(
        'family',
        `Unknown family code 0x${decoded.fields.family.toString(16)}`,
      );
    }
    const pinnedDest = destinations.get(familyName);
    if (pinnedDest === undefined || !bytesEqual(decoded.fields.destination, pinnedDest)) {
      throw new DestinationMismatchError(
        'destination',
        `Payment id does not pay destinations.${destinationKey(familyName)}`,
      );
    }

    const caip2 = toCaip2(
      decoded.fields.family,
      decoded.fields.networkRef,
      SUI_NETWORK_REF_MAP,
    );
    if (caip2 === undefined) {
      throw new DestinationMismatchError(
        'network',
        `Payment id network ref is not recognized for family "${familyName}"`,
      );
    }

    const override = anchorOverrides.get(caip2);
    if (override !== undefined) {
      if (
        override.scheme !== decoded.fields.scheme ||
        !bytesEqual(override.anchor, decoded.fields.anchor)
      ) {
        throw new DestinationMismatchError(
          'anchor',
          `Payment id anchor does not match configured anchor override for "${caip2}"`,
        );
      }
      return decoded;
    }

    const dep = registry.getSchemeDeployment(
      caip2,
      `${familyName}/${String(decoded.fields.scheme)}`,
    );
    const adapter = adapterSet.getByCode(decoded.fields.family);
    if (dep === undefined || dep.status !== 'active' || adapter === undefined) {
      throw new DestinationMismatchError(
        'anchor',
        `No active registry anchor for ${familyName}/${String(decoded.fields.scheme)} on "${caip2}"`,
      );
    }
    const expectedAnchor = adapter.parseAddress(dep.anchor);
    if (!bytesEqual(decoded.fields.anchor, expectedAnchor)) {
      throw new DestinationMismatchError(
        'anchor',
        `Payment id anchor does not match active registry anchor for "${caip2}"`,
      );
    }

    return decoded;
  }

  function assertRegisteredPaymentMatchesMinted(payment: Payment, minted: MintedId): void {
    const returned = assertOwnId(payment.id);
    const expected = decodeId(minted.id);

    if (payment.id !== minted.id) {
      if (!bytesEqual(returned.fields.destination, expected.fields.destination)) {
        throw new DestinationMismatchError('destination', 'API returned a payment id with a foreign destination');
      }
      if (!bytesEqual(returned.fields.anchor, expected.fields.anchor)) {
        throw new DestinationMismatchError('anchor', 'API returned a payment id with a foreign anchor');
      }
      if (returned.terms.amount !== expected.terms.amount) {
        throw new DestinationMismatchError('amount', 'API returned a payment id with a modified amount term');
      }
      throw new DestinationMismatchError('id', 'API returned a payment id that is not byte-equal to the minted id');
    }

    if (payment.deposit_address !== minted.deposit.address) {
      throw new DestinationMismatchError(
        'deposit_address',
        `API deposit_address ("${payment.deposit_address}") disagrees with local derivation ("${minted.deposit.address}")`,
      );
    }
  }

  async function assertFetchedPayment(payment: Payment): Promise<void> {
    const decoded = assertOwnId(payment.id);
    const familyName = familyNameByCode(decoded.fields.family);
    if (familyName === undefined) return;
    const caip2 = toCaip2(
      decoded.fields.family,
      decoded.fields.networkRef,
      SUI_NETWORK_REF_MAP,
    );
    if (caip2 === undefined) return;

    const adapter = adapterSet.forId(decoded);
    const anchor =
      anchorOverrides.get(caip2) ??
      anchorFromRegistry(snapshot, familyName, decoded.fields.scheme, caip2, adapters);
    const localDeposit = await adapter.deriveDeposit(decoded, anchor);
    if (payment.deposit_address !== localDeposit.address) {
      throw new DestinationMismatchError(
        'deposit_address',
        `API deposit_address ("${payment.deposit_address}") disagrees with local derivation ("${localDeposit.address}")`,
      );
    }
  }

  async function mint(params: MintParams): Promise<MintedId> {
    const net = resolveNetwork(registry, params.network);
    const anchorOverride = anchorOverrides.get(net.caip2);
    return await mintId(params, {
      destination: destinationOn(net),
      ...(orderSecret !== undefined ? { orderSecret } : {}),
      snapshot,
      adapters,
      checkoutOrigin,
      ...(anchorOverride !== undefined ? { anchorOverride } : {}),
    });
  }

  async function checkDestination(
    network: NetworkInput,
    address?: string,
  ): Promise<DestinationCheck> {
    const net = resolveNetwork(registry, network);
    const adapter = adapterFor(net);
    const destination = address !== undefined ? adapter.parseAddress(address) : destinationOn(net);
    const reader = readerFor(adapter, net.caip2);
    if (reader === undefined) {
      return { status: 'unchecked', reason: 'reader-failed' };
    }
    return await adapter.checkDestination(destination, hexToBytes(net.networkRef), reader);
  }

  /** The API runs the same check, so this one runs only on the merchant's own RPC. */
  async function refuseBadDestination(network: NetworkInput): Promise<void> {
    if (!rpcs.has(resolveNetwork(registry, network).caip2)) return;
    const check = await checkDestination(network);
    if (check.status === 'refused') {
      throw new DestinationRefusedError(network, check.code);
    }
  }

  async function createPayment(params: CreatePaymentParams): Promise<CreatedPayment> {
    await refuseBadDestination(params.network);
    return await register(params, await mint(params));
  }

  async function register(params: CreatePaymentParams, minted: MintedId): Promise<CreatedPayment> {
    const body: RegisterPaymentRequest = {
      id: minted.id,
      deposit_address: minted.deposit.address,
      ...(params.kind !== undefined ? { kind: params.kind } : {}),
      ...(params.metadata !== undefined ? { metadata: params.metadata } : {}),
      ...(params.merchantReference !== undefined
        ? { merchant_reference: params.merchantReference }
        : {}),
      ...(params.redirectUrl !== undefined ? { redirect_url: params.redirectUrl } : {}),
      ...(params.webhookUrl !== undefined ? { webhook_url: params.webhookUrl } : {}),
    };

    const payment = await transport.request<Payment>({
      method: 'POST',
      path: '/v2/payments',
      body,
      idempotencyKey: minted.digest,
    });

    assertRegisteredPaymentMatchesMinted(payment, minted);
    return { payment, checkoutUrl: minted.checkoutUrl };
  }

  async function createOrder(params: CreateOrderParams): Promise<CreatedOrder> {
    const payments = orderPayments(params);
    if (payments.length < 1 || payments.length > MAX_ORDER_OPTIONS) {
      throw new SdkConfigError(
        `An order needs 1 to ${String(MAX_ORDER_OPTIONS)} ways to pay, not ${String(payments.length)}`,
      );
    }

    const ready: { readonly payment: CreatePaymentParams; readonly minted: MintedId }[] = [];
    for (const payment of payments) {
      ready.push({ payment, minted: await mint(payment) });
    }
    await Promise.all(payments.map(({ network }) => refuseBadDestination(network)));

    const ids: string[] = [];
    for (const { payment, minted } of ready) {
      ids.push((await register(payment, minted)).payment.id);
    }

    const body: CreateOrderRequest = {
      payments: ids,
      ...(params.label !== undefined ? { label: params.label } : {}),
    };
    const order = await transport.request<Order>({
      method: 'POST',
      path: '/v2/orders',
      body,
      idempotencyKey: `ord_${bytesToHex(keccak_256(TEXT_ENCODER.encode(ids.join(','))))}`,
    });
    for (const payment of order.payments) {
      await assertFetchedPayment(payment);
    }

    return { order, checkoutUrl: `${checkoutOrigin}/o#${ids.join(',')}` };
  }

  async function getPayment(id: string): Promise<Payment> {
    const payment = await transport.request<Payment>({
      method: 'GET',
      path: `/v2/payments/${encodeURIComponent(id)}`,
    });
    await assertFetchedPayment(payment);
    return payment;
  }

  async function listPayments(
    params: { readonly cursor?: string; readonly limit?: number } = {},
  ): Promise<PaymentPage> {
    if (config.apiKey === undefined || config.apiKey.length === 0) {
      throw new SdkConfigError('listPayments needs an apiKey');
    }
    const page = await transport.request<ListPaymentsResponse>({
      method: 'GET',
      path: '/v2/payments',
      query: {
        ...(params.cursor !== undefined ? { cursor: params.cursor } : {}),
        ...(params.limit !== undefined ? { limit: params.limit } : {}),
      },
    });
    for (const payment of page.data) {
      await assertFetchedPayment(payment);
    }
    return { data: page.data, nextCursor: page.next_cursor };
  }

  function toAssetRef(net: Network, adapter: AnyFamilyAdapter, asset: AssetInput): AssetRef {
    const { raw, decimals, registryAsset } = resolveAssetInput(net, asset, registry, adapter);
    const caip19 =
      registryAsset?.id ??
      toCaip19(adapter.code, hexToBytes(net.networkRef), raw, SUI_NETWORK_REF_MAP);
    if (caip19 === undefined) {
      throw new SdkConfigError(`Cannot read this asset on ${net.name}`);
    }
    return { caip19, raw: raw ?? null, decimals: decimals ?? 0 };
  }

  /** The id's own asset is always read, listed or not. */
  function assetsToRead(
    decoded: DecodedId,
    adapter: AnyFamilyAdapter,
    networkId: string | undefined,
    requested: readonly AssetInput[] | undefined,
  ): readonly AssetRef[] {
    const net = networkId !== undefined ? registry.getNetwork(networkId) : undefined;
    if (net === undefined && requested !== undefined) {
      throw new SdkConfigError('assets needs a network that is in the registry');
    }
    const inputs =
      requested ?? snapshot.assets.filter((a) => a.network === networkId).map((a) => a.id);
    const refs = net !== undefined ? inputs.map((asset) => toAssetRef(net, adapter, asset)) : [];

    const ownAsset = toCaip19(
      decoded.fields.family,
      decoded.fields.networkRef,
      decoded.terms.asset,
      SUI_NETWORK_REF_MAP,
    );
    if (ownAsset === undefined || refs.some((ref) => ref.caip19 === ownAsset)) return refs;
    return [
      ...refs,
      {
        caip19: ownAsset,
        raw: decoded.terms.asset ?? null,
        decimals: registry.getAsset(ownAsset)?.decimals ?? 0,
      },
    ];
  }

  async function readDeposit(
    id: string,
    opts: { readonly assets?: readonly AssetInput[] } = {},
  ): Promise<ReadDepositResult> {
    const decoded = decodeId(id);
    const adapter = adapterSet.forId(decoded);
    const { family, networkRef } = decoded.fields;
    const networkId = toCaip2(family, networkRef, SUI_NETWORK_REF_MAP);
    const reader = networkId !== undefined ? readerFor(adapter, networkId) : undefined;
    if (reader === undefined) {
      throw new SdkConfigError(`No RPC for "${String(networkId)}". Set one in rpcs in createZkpay`);
    }
    const assets = assetsToRead(decoded, adapter, networkId, opts.assets);

    const anchor = await adapter.checkAnchor(decoded, { reader });
    if (anchor.status !== 'verified') {
      throw new ZkpayError(
        'ANCHOR_NOT_VERIFIED',
        `Cannot read deposit: anchor check returned ${anchor.status} (${anchor.reason})`,
      );
    }

    const deposit = await adapter.deriveDeposit(decoded, anchor.anchor);
    const balances = await adapter.readBalances(deposit, assets, reader);
    return { deposit, anchor, balances };
  }

  return {
    createPayment,
    createOrder,
    getPayment,
    listPayments,
    verifyWebhook: (rawBody, headers, opts) =>
      verifyWebhook(rawBody, headers, {
        ...opts,
        pinnedDestinations: Object.fromEntries(destinations),
        snapshot,
        ...(config.webhookSigners !== undefined ? { signers: config.webhookSigners } : {}),
        ...(config.webhookEnvironment !== undefined
          ? { environment: config.webhookEnvironment }
          : {}),
      }),
    checkDestination,
    assertOwnId,
    readDeposit,
    mintId: mint,
  };
}
