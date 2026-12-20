import { keccak_256 } from '@noble/hashes/sha3.js';
import {
  FAMILY_CODES,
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
  type VerifiedAnchor,
} from '@zkpay/core';
import { eip155Adapter } from '@zkpay/family-evm';
import { solanaAdapter } from '@zkpay/family-solana';
import { suiAdapter } from '@zkpay/family-sui';
import {
  NETWORKS,
  REGISTRY_PACKAGE_NAME,
  SNAPSHOT_SHA256,
  SPEC_REF,
  SUI_NETWORK_REF_MAP,
  createRegistryClient,
  getSnapshot,
  type Snapshot,
} from '@zkpay/registry';
import {
  formatAmount,
  parseAmount,
  type AmountInput,
} from './amounts.js';
import {
  ApiTransport,
  DEFAULT_API_BASE_URL,
  type SdkLogger,
} from './api/client.js';
import type {
  CreateOrderRequest,
  ForwardLedgerItem,
  ForwardListResponse,
  ListPaymentsResponse,
  OpenApiComponents,
  OpenApiPaths,
  OpenApiWebhooks,
  Order,
  OrderListResponse,
  Payment,
  PaymentOwner,
  PaymentSettlement,
  PaymentTransfer,
  RegisterPaymentRequest,
} from './api/types.js';
import {
  API_ERROR_CODES,
  AmountError,
  DestinationMismatchError,
  DestinationRefusedError,
  SdkConfigError,
  WebhookVerificationError,
  ZkpayApiError,
  type KnownApiErrorCode,
  type WebhookVerificationErrorCode,
} from './errors.js';
import {
  DEFAULT_CHECKOUT_ORIGIN,
  DEFAULT_LAUNCH_ADAPTERS,
  anchorFromRegistry,
  mintId,
  resolveAssetInput,
  type AssetInput,
  type CustomAssetInput,
  type MintContext,
  type MintParams,
  type MintedId,
  type ResolvedAssetTerm,
} from './mint.js';
import {
  WEBHOOK_DOMAIN,
  WEBHOOK_DOMAIN_SEPARATOR,
  WEBHOOK_TYPEHASH,
  computeWebhookDigest,
  recoverWebhookSigner,
  verifyWebhook,
  type VerifiedWebhook,
  type VerifyWebhookExpectedTerms,
  type VerifyWebhookOptions,
  type WebhookEvent,
  type WebhookPaymentPayload,
} from './webhooks.js';

export const SDK_LAUNCH_FAMILIES = [
  eip155Adapter.family,
  solanaAdapter.family,
  suiAdapter.family,
] as const;

export const SDK_REGISTRY_SOURCE = REGISTRY_PACKAGE_NAME;

export {
  API_ERROR_CODES,
  AmountError,
  DEFAULT_API_BASE_URL,
  DEFAULT_CHECKOUT_ORIGIN,
  DEFAULT_LAUNCH_ADAPTERS,
  DestinationMismatchError,
  DestinationRefusedError,
  NETWORKS,
  SNAPSHOT_SHA256,
  SPEC_REF,
  SdkConfigError,
  WEBHOOK_DOMAIN,
  WEBHOOK_DOMAIN_SEPARATOR,
  WEBHOOK_TYPEHASH,
  WebhookVerificationError,
  ZkpayApiError,
  ZkpayError,
  anchorFromRegistry,
  computeWebhookDigest,
  formatAmount,
  mintId,
  parseAmount,
  recoverWebhookSigner,
  resolveAssetInput,
  verifyWebhook,
  type AmountInput,
  type AssetInput,
  type CreateOrderRequest,
  type CustomAssetInput,
  type ForwardLedgerItem,
  type ForwardListResponse,
  type KnownApiErrorCode,
  type ListPaymentsResponse,
  type MintContext,
  type MintParams,
  type MintedId,
  type OpenApiComponents,
  type OpenApiPaths,
  type OpenApiWebhooks,
  type Order,
  type OrderListResponse,
  type Payment,
  type PaymentOwner,
  type PaymentSettlement,
  type PaymentTransfer,
  type RegisterPaymentRequest,
  type ResolvedAssetTerm,
  type SdkLogger,
  type VerifiedWebhook,
  type VerifyWebhookExpectedTerms,
  type VerifyWebhookOptions,
  type WebhookEvent,
  type WebhookPaymentPayload,
  type WebhookVerificationErrorCode,
};

export interface ZkpayConfig {
  /**
   * Merchant's public fund-receiving destinations per family (e.g. `{ eip155: '0x...', solana: '...', sui: '0x...' }`).
   * Should be dedicated payout wallets (cold wallet or multisig), separate from operational dashboard sign-in wallets (`D-175`).
   * Exchange deposit addresses are supported only when no destination tag/memo is required (`D-154`).
   */
  readonly destinations: Readonly<Record<string, string>>;
  /**
   * Optional API key (`zk_live_...` or `zk_test_...`) created in `app.zkpay.cc` (`D-175`).
   * - When set: sends `Authorization: Bearer <key>` to `api.zkpay.cc` (strictly isolated: `zk_live_` = mainnet only, `zk_test_` = testnet only).
   * - When omitted: local/protocol-mode calls work offline and `createPayment`/`createOrder` register anonymously under strict IP rate limits.
   */
  readonly apiKey?: string;
  /**
   * Optional >= 32-byte secret for deterministic HMAC order nonces (`orderNonce`). Never sent to zkpay.
   * - When set: retrying with the same `orderId` + stored terms mints the exact same byte-identical ID and deposit address.
   * - When omitted: every mint uses a fresh CSPRNG random nonce; persist and reuse the returned ID on retries.
   */
  readonly orderSecret?: Uint8Array | string;
  /** Optional API base URL override (defaults to `https://api.zkpay.cc`). */
  readonly baseUrl?: string;
  /** Optional checkout origin override (defaults to `https://pay.zkpay.cc`). */
  readonly checkoutOrigin?: string;
  /** Optional CAIP-2 -> RPC URL(s) map for `checkDestination` and `readDeposit` (`D-174`). */
  readonly rpcs?: Readonly<Record<string, string | readonly string[]>>;
  /** Optional extra or override family adapters appended on top of the launched pure-JS roots. */
  readonly adapters?: readonly AnyFamilyAdapter[];
  /** Optional registry snapshot override (defaults to bundled hash-pinned `@zkpay/registry` snapshot). */
  readonly snapshot?: Snapshot;
  /** Optional webhook signer address override for self-hosted or test relays. */
  readonly webhookSigners?: readonly string[];
  /** Optional webhook signer environment (`'production'` default). */
  readonly webhookEnvironment?: string;
  /** Optional HTTP request timeout in milliseconds (default `10_000`). */
  readonly timeoutMs?: number;
  /** Optional custom `fetch` implementation (for testing or custom agents). */
  readonly fetch?: typeof globalThis.fetch;
  /** Optional logger (silent by default; never logs keys, payloads, or webhook bodies). */
  readonly logger?: SdkLogger;
  /** Optional sleep override for retry testing. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Optional per-network `VerifiedAnchor` overrides (for local/devnet testing). */
  readonly anchorOverrides?: Readonly<Record<string, VerifiedAnchor>>;
}

export interface CreatePaymentParams extends MintParams {
  readonly kind?: 'single' | 'reusable' | 'per_customer' | (string & {});
  readonly metadata?: Readonly<Record<string, string>>;
  readonly merchantReference?: string;
  readonly redirectUrl?: string;
  /** Anonymous registrations only (rejected by API when `apiKey` is set). */
  readonly webhookUrl?: string;
}

export interface CreatedPayment {
  readonly payment: Payment;
  readonly checkoutUrl: string;
}

export type CreateOrderParams =
  | (Omit<MintParams, 'network'> & {
      readonly orderId: string;
      readonly networks: readonly string[];
      readonly label?: string;
      readonly metadata?: Readonly<Record<string, string>>;
      readonly merchantReference?: string;
      readonly redirectUrl?: string;
      readonly webhookUrl?: string;
    })
  | {
      readonly orderId: string;
      readonly options: readonly (Omit<MintParams, 'orderId'> & {
        readonly metadata?: Readonly<Record<string, string>>;
        readonly merchantReference?: string;
        readonly redirectUrl?: string;
        readonly webhookUrl?: string;
      })[];
      readonly label?: string;
    };

export interface ReadDepositResult {
  readonly deposit: Deposit;
  readonly anchor: AnchorCheck;
  readonly balances: readonly Balance[];
}

export interface ZkpayClient {
  mintId(params: MintParams): Promise<MintedId>;
  createPayment(params: CreatePaymentParams): Promise<CreatedPayment>;
  createOrder(params: CreateOrderParams): Promise<Order>;
  getPayment(idOrDigest: string): Promise<Payment>;
  listPayments(params?: { readonly cursor?: string; readonly limit?: number }): Promise<{
    readonly data: readonly Payment[];
    readonly nextCursor: string | null;
  }>;
  assertOwnId(idText: string): DecodedId;
  readDeposit(
    idText: string,
    opts?: {
      readonly rpc?: string | readonly string[];
      readonly reader?: unknown;
      readonly assets?: readonly AssetRef[];
    },
  ): Promise<ReadDepositResult>;
  checkDestination(
    network: string,
    opts?: {
      readonly rpc?: string | readonly string[];
      readonly reader?: unknown;
      readonly destination?: string;
    },
  ): Promise<DestinationCheck>;
  verifyWebhook(
    rawBody: string | Uint8Array,
    headers: Headers | Readonly<Record<string, string | string[] | undefined>>,
    opts: Omit<VerifyWebhookOptions, 'pinnedDestinations'>,
  ): Promise<VerifiedWebhook>;
}

const TEXT_ENCODER = new TextEncoder();

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

function mergeAdapters(extra?: readonly AnyFamilyAdapter[]): readonly AnyFamilyAdapter[] {
  if (extra === undefined || extra.length === 0) {
    return DEFAULT_LAUNCH_ADAPTERS;
  }
  const byCode = new Map<number, AnyFamilyAdapter>();
  for (const a of DEFAULT_LAUNCH_ADAPTERS) {
    byCode.set(a.code, a);
  }
  for (const a of extra) {
    byCode.set(a.code, a);
  }
  return [...byCode.values()];
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Creates a configured zkpay v2 merchant SDK client (`SDK-09`, `D-169`, `D-174`, `D-175`).
 * Auto-wires the launched pure-JS family roots (`eip155`, `solana`, `sui`) internally with zero
 * `viem`, `@solana/kit`, or `@mysten/sui` dependency.
 */
export function createZkpay(config: ZkpayConfig): ZkpayClient {
  const adapters = mergeAdapters(config.adapters);
  const adapterSet = createAdapterSet(adapters);
  const snapshot = config.snapshot ?? getSnapshot();
  const registry = createRegistryClient(snapshot);
  const checkoutOrigin = (config.checkoutOrigin ?? DEFAULT_CHECKOUT_ORIGIN).replace(/\/+$/, '');

  // Validate orderSecret length upfront if provided
  let secretBytes: Uint8Array | undefined;
  if (config.orderSecret !== undefined) {
    const rawSecret =
      typeof config.orderSecret === 'string'
        ? TEXT_ENCODER.encode(config.orderSecret)
        : config.orderSecret.slice();
    if (rawSecret.length < 32) {
      throw new SdkConfigError('orderSecret must be at least 32 bytes');
    }
    secretBytes = rawSecret;
  }

  // Validate and parse every pinned destination upfront
  const pinnedByFamily = new Map<string, Uint8Array>();
  const pinnedDestinationsRecord: Record<string, Uint8Array> = {};
  for (const [family, addrText] of Object.entries(config.destinations)) {
    const familyCode = (FAMILY_CODES as Readonly<Record<string, number>>)[family];
    if (familyCode === undefined) {
      throw new SdkConfigError(`Unknown family "${family}" in destinations`);
    }
    const adapter = adapterSet.getByCode(familyCode);
    if (adapter === undefined) {
      throw new SdkConfigError(
        `No adapter registered for pinned destination family "${family}"`,
      );
    }
    const parsed = adapter.parseAddress(addrText);
    pinnedByFamily.set(family, parsed);
    pinnedDestinationsRecord[family] = parsed;
  }

  const transport = new ApiTransport({
    ...(config.baseUrl !== undefined ? { baseUrl: config.baseUrl } : {}),
    ...(config.apiKey !== undefined ? { apiKey: config.apiKey } : {}),
    ...(config.timeoutMs !== undefined ? { timeoutMs: config.timeoutMs } : {}),
    ...(config.fetch !== undefined ? { fetch: config.fetch } : {}),
    ...(config.logger !== undefined ? { logger: config.logger } : {}),
    ...(config.sleep !== undefined ? { sleep: config.sleep } : {}),
  });

  function resolveReader(
    adapter: AnyFamilyAdapter,
    networkCaip2: string,
    opts?: { readonly rpc?: string | readonly string[]; readonly reader?: unknown },
  ): unknown {
    if (opts?.reader !== undefined) {
      return opts.reader;
    }
    const rpc = opts?.rpc ?? config.rpcs?.[networkCaip2];
    if (rpc !== undefined) {
      return adapter.createReader(rpc);
    }
    return undefined;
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
    const pinnedDest = pinnedByFamily.get(familyName);
    if (pinnedDest === undefined || !bytesEqual(decoded.fields.destination, pinnedDest)) {
      throw new DestinationMismatchError(
        'destination',
        `Payment id destination does not match pinned destination for family "${familyName}"`,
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

    const override = config.anchorOverrides?.[caip2];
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
      config.anchorOverrides?.[caip2] ??
      anchorFromRegistry(snapshot, familyName, decoded.fields.scheme, caip2, adapters);
    const localDeposit = await adapter.deriveDeposit(decoded, anchor);
    if (payment.deposit_address !== localDeposit.address) {
      throw new DestinationMismatchError(
        'deposit_address',
        `API deposit_address ("${payment.deposit_address}") disagrees with local derivation ("${localDeposit.address}")`,
      );
    }
  }

  async function doMintId(params: MintParams): Promise<MintedId> {
    const net = registry.getNetwork(params.network);
    if (net === undefined) {
      throw new SdkConfigError(`Unknown network "${params.network}" in registry snapshot`);
    }
    const pinnedDest = pinnedByFamily.get(net.family);
    if (pinnedDest === undefined) {
      throw new SdkConfigError(
        `No pinned destination configured for family "${net.family}" (required by "${params.network}")`,
      );
    }
    const override = config.anchorOverrides?.[params.network];
    return await mintId(params, {
      destination: pinnedDest,
      ...(secretBytes !== undefined ? { orderSecret: secretBytes } : {}),
      snapshot,
      adapters,
      checkoutOrigin,
      ...(override !== undefined ? { anchorOverride: override } : {}),
    });
  }

  async function doCheckDestination(
    network: string,
    opts?: {
      readonly rpc?: string | readonly string[];
      readonly reader?: unknown;
      readonly destination?: string;
    },
  ): Promise<DestinationCheck> {
    const net = registry.getNetwork(network);
    if (net === undefined) {
      throw new SdkConfigError(`Unknown network "${network}" in registry snapshot`);
    }
    const familyCode = (FAMILY_CODES as Readonly<Record<string, number>>)[net.family];
    if (familyCode === undefined) {
      throw new SdkConfigError(`Unknown family "${net.family}"`);
    }
    const adapter = adapterSet.getByCode(familyCode);
    if (adapter === undefined) {
      throw new SdkConfigError(`No adapter registered for family "${net.family}"`);
    }
    const destBytes =
      opts?.destination !== undefined
        ? adapter.parseAddress(opts.destination)
        : pinnedByFamily.get(net.family);
    if (destBytes === undefined) {
      throw new SdkConfigError(`No destination provided or pinned for family "${net.family}"`);
    }
    const reader = resolveReader(adapter, network, opts);
    if (reader === undefined) {
      return { status: 'unchecked', reason: 'reader-failed' };
    }
    return await adapter.checkDestination(destBytes, hexToBytes(net.networkRef), reader);
  }

  async function registerSinglePayment(params: CreatePaymentParams): Promise<CreatedPayment> {
    const net = registry.getNetwork(params.network);
    if (net === undefined) {
      throw new SdkConfigError(`Unknown network "${params.network}" in registry snapshot`);
    }
    const familyCode = (FAMILY_CODES as Readonly<Record<string, number>>)[net.family];
    const adapter = familyCode !== undefined ? adapterSet.getByCode(familyCode) : undefined;
    if (adapter !== undefined) {
      const reader = resolveReader(adapter, params.network, params);
      if (reader !== undefined) {
        const destCheck = await doCheckDestination(params.network, { reader });
        if (destCheck.status === 'refused') {
          throw new DestinationRefusedError(params.network, destCheck.code);
        }
      }
    }

    const minted = await doMintId(params);
    const reqBody: RegisterPaymentRequest = {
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
      body: reqBody,
      idempotencyKey: minted.digest,
    });

    assertRegisteredPaymentMatchesMinted(payment, minted);
    return { payment, checkoutUrl: minted.checkoutUrl };
  }

  return {
    mintId: doMintId,

    createPayment: registerSinglePayment,

    async createOrder(params: CreateOrderParams): Promise<Order> {
      const entries: CreatePaymentParams[] =
        'options' in params
          ? params.options.map((opt) => ({
              ...opt,
              orderId: params.orderId,
            }))
          : params.networks.map((network) => ({
              network,
              orderId: params.orderId,
              ...(params.asset !== undefined ? { asset: params.asset } : {}),
              ...(params.amount !== undefined ? { amount: params.amount } : {}),
              ...(params.quoteExpiry !== undefined ? { quoteExpiry: params.quoteExpiry } : {}),
              ...(params.rpc !== undefined ? { rpc: params.rpc } : {}),
              ...(params.reader !== undefined ? { reader: params.reader } : {}),
              ...(params.metadata !== undefined ? { metadata: params.metadata } : {}),
              ...(params.merchantReference !== undefined
                ? { merchantReference: params.merchantReference }
                : {}),
              ...(params.redirectUrl !== undefined ? { redirectUrl: params.redirectUrl } : {}),
              ...(params.webhookUrl !== undefined ? { webhookUrl: params.webhookUrl } : {}),
            }));

      if (entries.length < 1 || entries.length > 10) {
        throw new SdkConfigError('createOrder requires between 1 and 10 payment options');
      }

      const registered: CreatedPayment[] = [];
      for (const entry of entries) {
        registered.push(await registerSinglePayment(entry));
      }

      const digests = registered.map((r) => r.payment.digest);
      const orderReq: CreateOrderRequest = {
        payments: digests,
        ...(params.label !== undefined ? { label: params.label } : {}),
      };

      const orderIdemBytes = keccak_256(TEXT_ENCODER.encode(digests.join(',')));
      let orderIdemHex = '';
      for (const byte of orderIdemBytes) {
        orderIdemHex += byte.toString(16).padStart(2, '0');
      }

      const order = await transport.request<Order>({
        method: 'POST',
        path: '/v2/orders',
        body: orderReq,
        idempotencyKey: `ord_${orderIdemHex}`,
      });

      // Decode-and-assert every payment returned inside the order
      for (const p of order.payments) {
        await assertFetchedPayment(p);
      }

      return order;
    },

    async getPayment(idOrDigest: string): Promise<Payment> {
      const payment = await transport.request<Payment>({
        method: 'GET',
        path: `/v2/payments/${encodeURIComponent(idOrDigest)}`,
      });
      await assertFetchedPayment(payment);
      return payment;
    },

    async listPayments(params?: { readonly cursor?: string; readonly limit?: number }) {
      if (config.apiKey === undefined || config.apiKey.length === 0) {
        throw new SdkConfigError('listPayments requires apiKey (owner-only route, D-56)');
      }
      const res = await transport.request<ListPaymentsResponse>({
        method: 'GET',
        path: '/v2/payments',
        ...(params !== undefined
          ? {
              query: {
                ...(params.cursor !== undefined ? { cursor: params.cursor } : {}),
                ...(params.limit !== undefined ? { limit: params.limit } : {}),
              },
            }
          : {}),
      });
      for (const payment of res.data) {
        await assertFetchedPayment(payment);
      }
      return { data: res.data, nextCursor: res.next_cursor };
    },

    assertOwnId,

    async readDeposit(
      idText: string,
      opts?: {
        readonly rpc?: string | readonly string[];
        readonly reader?: unknown;
        readonly assets?: readonly AssetRef[];
      },
    ): Promise<ReadDepositResult> {
      const decoded = decodeId(idText);
      const adapter = adapterSet.forId(decoded);
      const caip2 = toCaip2(
        decoded.fields.family,
        decoded.fields.networkRef,
        SUI_NETWORK_REF_MAP,
      );
      const reader = caip2 !== undefined ? resolveReader(adapter, caip2, opts) : opts?.reader;

      // Always verify via the chain/offline adapter check — never the registry source (`SDK-09`).
      const anchor = await adapter.checkAnchor(
        decoded,
        reader !== undefined ? { reader } : undefined,
      );
      if (anchor.status !== 'verified') {
        throw new ZkpayError(
          'ANCHOR_NOT_VERIFIED',
          `Cannot read deposit: anchor check returned ${anchor.status} (${anchor.reason})`,
        );
      }

      const deposit = await adapter.deriveDeposit(decoded, anchor.anchor);
      if (reader === undefined) {
        throw new SdkConfigError(
          `readDeposit requires opts.reader, opts.rpc, or rpcs["${String(caip2)}"]`,
        );
      }

      // Build asset list: caller-specified or default registry assets, ALWAYS including the id's own asset term (D-174).
      const assetsToRead: AssetRef[] = [];
      const seenCaip = new Set<string>();

      const idCaip19 = toCaip19(
        decoded.fields.family,
        decoded.fields.networkRef,
        decoded.terms.asset,
        SUI_NETWORK_REF_MAP,
      );

      if (opts?.assets !== undefined) {
        for (const a of opts.assets) {
          assetsToRead.push(a);
          seenCaip.add(a.caip19);
        }
      } else if (caip2 !== undefined) {
        const net = registry.getNetwork(caip2);
        if (net !== undefined) {
          for (const regAsset of snapshot.assets) {
            if (regAsset.network !== caip2) continue;
            const resolved = resolveAssetInput(net, regAsset.id, registry, adapter);
            assetsToRead.push({
              caip19: regAsset.id,
              raw: resolved.raw ?? null,
              decimals: regAsset.decimals,
            });
            seenCaip.add(regAsset.id);
          }
        }
      }

      if (idCaip19 !== undefined && !seenCaip.has(idCaip19)) {
        const regAsset = registry.getAsset(idCaip19);
        assetsToRead.push({
          caip19: idCaip19,
          raw: decoded.terms.asset ?? null,
          decimals: regAsset?.decimals ?? 0,
        });
      }

      const balances = await adapter.readBalances(deposit, assetsToRead, reader);
      return { deposit, anchor, balances };
    },

    checkDestination: doCheckDestination,

    async verifyWebhook(rawBody, headers, opts) {
      return await verifyWebhook(rawBody, headers, {
        ...opts,
        pinnedDestinations: pinnedDestinationsRecord,
        ...(opts.signers !== undefined
          ? { signers: opts.signers }
          : config.webhookSigners !== undefined
            ? { signers: config.webhookSigners }
            : {}),
        ...(opts.environment !== undefined
          ? { environment: opts.environment }
          : config.webhookEnvironment !== undefined
            ? { environment: config.webhookEnvironment }
            : {}),
      });
    },
  };
}
