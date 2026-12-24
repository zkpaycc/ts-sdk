import {
  CORE_TERM_TAGS,
  UnsupportedAnchorError,
  UnsupportedFamilyError,
  UnsupportedSchemeError,
  createAdapterSet,
  decodeId,
  digest,
  digestHex,
  encodeId,
  orderNonce,
  paymentRef,
  randomNonce,
  type AdapterSet,
  type AnyFamilyAdapter,
  type Deposit,
  type SchemeConstants,
  type Term,
  type VerifiedAnchor,
} from '@zkpay/core';
import { issueVerifiedAnchor } from '@zkpay/core/adapter-internal';
import {
  eip155Adapter,
  schemeConstants as evmSchemeConstants,
} from '@zkpay/family-evm';
import {
  encodeSolanaAssetTerm,
  schemeConstants as solanaSchemeConstants,
  solanaAdapter,
} from '@zkpay/family-solana';
import {
  schemeConstants as suiSchemeConstants,
  suiAdapter,
} from '@zkpay/family-sui';
import {
  createRegistryClient,
  getSnapshot,
  type Asset,
  type Network,
  type RegistryClient,
  type SchemeDeployment,
  type Snapshot,
} from '@zkpay/registry';
import {
  encodeMinimalBigUint,
  parseAmount,
  type AmountInput,
} from './amounts.js';
import { SdkConfigError } from './errors.js';

export const DEFAULT_CHECKOUT_ORIGIN = 'https://pay.zkpay.cc' as const;

/**
 * Launched v2.0 pure-JS family adapter roots (`D-110`, `D-174`).
 * Zero `viem`, `@solana/kit`, or `@mysten/sui` imports.
 */
export const DEFAULT_LAUNCH_ADAPTERS: readonly AnyFamilyAdapter[] = Object.freeze([
  eip155Adapter as unknown as AnyFamilyAdapter,
  solanaAdapter as unknown as AnyFamilyAdapter,
  suiAdapter as unknown as AnyFamilyAdapter,
]);

export type CustomAssetInput =
  | { readonly caip19: string; readonly decimals?: number }
  | { readonly address: string; readonly decimals?: number; readonly standard?: string };

export type AssetInput = string | CustomAssetInput;

export interface ResolvedAssetTerm {
  /** Term `0x01` raw bytes (`undefined` for native coin). */
  readonly raw: Uint8Array | undefined;
  /** Known asset decimals (`undefined` for unlisted custom tokens without caller decimals). */
  readonly decimals: number | undefined;
  /** Matched official registry asset, if any. */
  readonly registryAsset: Asset | undefined;
}

export interface MintParams {
  /** CAIP-2 network identifier (e.g. `NETWORKS.BASE` = `'eip155:8453'`). */
  readonly network: string;
  /**
   * Asset to request:
   * - omitted / `undefined`: native coin of `network`
   * - official symbol (e.g. `'USDC'`, `'USDT'`) or official CAIP-19 string
   * - permissionless custom token (`{ caip19, decimals? }` or `{ address, decimals?, standard? }`, `D-174`)
   */
  readonly asset?: AssetInput;
  /** Requested amount: exact decimal string in asset units or atomic `bigint`. Omitted = open amount. */
  readonly amount?: AmountInput;
  /** Optional quote expiry (`Date` or Unix epoch seconds). */
  readonly quoteExpiry?: Date | number;
  /** Optional order ID; when `orderSecret` is also supplied, derives deterministic HMAC nonce. */
  readonly orderId?: string;
  /** Optional custom RPC URL(s) (used by `createPayment` / `createOrder` for `checkDestination`). */
  readonly rpc?: string | readonly string[];
  /** Optional advanced `FamilyReader` override (takes precedence over `rpc`). */
  readonly reader?: unknown;
}

export interface MintContext {
  /**
   * Public payout destination address for this payment's family.
   * Should be a dedicated fund-receiving wallet (e.g. cold wallet or multisig), separate from
   * any operational dashboard sign-in wallet (`D-175`). Note: exchange deposit addresses are
   * supported on account-based families only when no destination tag/memo is required (`D-154`).
   */
  readonly destination: string | Uint8Array;
  /** Optional >= 32-byte secret for deterministic HMAC order nonces (`orderNonce`); never sent to zkpay. */
  readonly orderSecret?: Uint8Array | string;
  /** Optional registry snapshot override (defaults to bundled hash-pinned `@zkpay/registry` snapshot). */
  readonly snapshot?: Snapshot;
  /** Optional extra or override family adapters (defaults to `DEFAULT_LAUNCH_ADAPTERS`). */
  readonly adapters?: readonly AnyFamilyAdapter[];
  /** Optional explicit scheme number (defaults to newest `active` scheme for `network`). */
  readonly scheme?: number;
  /** Optional checkout origin for `checkoutUrl` (defaults to `https://pay.zkpay.cc`). */
  readonly checkoutOrigin?: string;
  /** Optional explicit verified anchor override (for local/devnet testing with non-registry anchors). */
  readonly anchorOverride?: VerifiedAnchor;
}

export interface MintedId {
  readonly id: string;
  readonly digest: string;
  readonly ref: string;
  readonly deposit: Deposit;
  readonly checkoutUrl: string;
}

const TEXT_ENCODER = new TextEncoder();
const CLOSED_SCHEME_STATUSES = new Set(['issuance-closed', 'recovery-only']);
const SDK_UPGRADE_GUIDANCE = 'Update @zkpay/sdk to the latest version.';

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new SdkConfigError(`Invalid hex value: "${hex}"`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

function parseSchemeSlug(slug: string): { readonly family: string; readonly version: number } | null {
  const match = /^([a-z0-9-]+)\/([0-9]+)$/.exec(slug);
  if (match === null || match[1] === undefined || match[2] === undefined) {
    return null;
  }
  return { family: match[1], version: Number.parseInt(match[2], 10) };
}

function buildSchemeConstantsForDeployment(
  family: string,
  scheme: number,
  dep: SchemeDeployment,
  anchorBytes: Uint8Array,
): SchemeConstants {
  if (family === 'eip155' && scheme === 1) {
    const c = evmSchemeConstants();
    if (!bytesEqual(anchorBytes, c.factoryBytes)) {
      throw new UnsupportedAnchorError(
        `Registry eip155/1 anchor (${dep.anchor}) does not match compiled factory (${c.factory}). ${SDK_UPGRADE_GUIDANCE}`,
        'anchor-mismatch',
      );
    }
    return {
      factory: c.factory,
      implementation: c.implementation,
      implementationBytes: c.implementationBytes,
      treasury: c.treasury,
      feeGas: c.feeGas,
      feeOverhead: c.feeOverhead,
      status: c.status,
    };
  }
  if (family === 'solana' && scheme === 1) {
    const c = solanaSchemeConstants();
    return {
      programId: dep.anchor,
      treasury: dep.treasury.length > 0 ? dep.treasury : c.treasury,
      programHash: c.programHash,
      elfLength: c.elfLength,
      status: c.status,
    };
  }
  if (family === 'sui' && scheme === 1) {
    const c = suiSchemeConstants();
    if (dep.treasury.toLowerCase() !== c.treasury) {
      throw new UnsupportedAnchorError(
        `Registry sui/1 treasury ("${dep.treasury}") does not match the scheme treasury (${c.treasury}). ${SDK_UPGRADE_GUIDANCE}`,
        'anchor-mismatch',
      );
    }
    return {
      registryId: dep.anchor,
      treasury: c.treasury,
      packageDigestHex: c.packageDigestHex,
      freezeListObjectId: c.freezeListObjectId,
      accumulatorRootObjectId: c.accumulatorRootObjectId,
      status: c.status,
    };
  }
  return {
    anchor: dep.anchor,
    treasury: dep.treasury,
  };
}

/**
 * Builds a `VerifiedAnchor` with `source: 'registry'` for an `active` scheme deployment in a
 * registry snapshot (`SDK-09`, `SDK-17`). Refuses any non-`active` deployment.
 */
export function anchorFromRegistry(
  snapshot: Snapshot,
  family: string,
  scheme: number,
  network: string,
  adapters: readonly AnyFamilyAdapter[] = DEFAULT_LAUNCH_ADAPTERS,
): VerifiedAnchor {
  const client = createRegistryClient(snapshot);
  const net = client.getNetwork(network);
  if (net === undefined || net.family !== family) {
    throw new UnsupportedAnchorError(
      `Network "${network}" for family "${family}" not found in registry snapshot`,
      'network-mismatch',
    );
  }
  const schemeSlug = `${family}/${String(scheme)}`;
  const dep = client.getSchemeDeployment(network, schemeSlug);
  if (dep !== undefined && CLOSED_SCHEME_STATUSES.has(dep.status)) {
    throw new UnsupportedAnchorError(
      `Scheme "${schemeSlug}" on "${network}" is closed for new payments (status: ${dep.status}). ${SDK_UPGRADE_GUIDANCE}`,
      'not-deployed',
    );
  }
  if (dep === undefined || dep.status !== 'active') {
    throw new UnsupportedAnchorError(
      `No active ${schemeSlug} deployment for "${network}" in registry snapshot`,
      'not-deployed',
    );
  }

  const adapterSet = createAdapterSet(adapters);
  const adapter = adapterSet.getByFamily(family);
  if (adapter === undefined) {
    throw new UnsupportedFamilyError(family);
  }
  if (!adapter.schemes.includes(scheme)) {
    throw new UnsupportedSchemeError(family, scheme);
  }

  const anchorBytes = adapter.parseAddress(dep.anchor);
  const networkRefBytes = hexToBytes(net.networkRef);
  const constants = buildSchemeConstantsForDeployment(family, scheme, dep, anchorBytes);

  return issueVerifiedAnchor({
    family,
    scheme,
    anchor: anchorBytes,
    network: networkRefBytes,
    source: 'registry',
    constants,
  });
}

function resolveNewestActiveScheme(
  snapshot: Snapshot,
  caip2: string,
  family: string,
  explicitScheme?: number,
): SchemeDeployment {
  const matching = snapshot.schemeDeployments
    .filter((dep) => dep.caip2 === caip2 && dep.status === 'active')
    .map((dep) => ({ dep, parsed: parseSchemeSlug(dep.scheme) }))
    .filter(
      (item): item is { dep: SchemeDeployment; parsed: { family: string; version: number } } =>
        item.parsed !== null && item.parsed.family === family,
    );

  if (explicitScheme !== undefined) {
    const exact = matching.find((m) => m.parsed.version === explicitScheme);
    if (exact === undefined) {
      const requestedSlug = `${family}/${String(explicitScheme)}`;
      const closed = snapshot.schemeDeployments.find(
        (dep) =>
          dep.caip2 === caip2 &&
          dep.scheme === requestedSlug &&
          CLOSED_SCHEME_STATUSES.has(dep.status),
      );
      if (closed !== undefined) {
        throw new UnsupportedAnchorError(
          `Scheme "${requestedSlug}" on "${caip2}" is closed for new payments (status: ${closed.status}). ${SDK_UPGRADE_GUIDANCE}`,
          'not-deployed',
        );
      }
      throw new UnsupportedAnchorError(
        `No active ${requestedSlug} deployment for "${caip2}"`,
        'not-deployed',
      );
    }
    return exact.dep;
  }

  matching.sort((a, b) => b.parsed.version - a.parsed.version);
  const newest = matching[0];
  if (newest === undefined) {
    const hasClosed = snapshot.schemeDeployments.some((dep) => {
      if (dep.caip2 !== caip2 || !CLOSED_SCHEME_STATUSES.has(dep.status)) {
        return false;
      }
      const parsed = parseSchemeSlug(dep.scheme);
      return parsed?.family === family;
    });
    if (hasClosed) {
      throw new UnsupportedAnchorError(
        `All ${family} schemes on "${caip2}" are closed for new payments. ${SDK_UPGRADE_GUIDANCE}`,
        'not-deployed',
      );
    }
    throw new UnsupportedAnchorError(
      `No active ${family} scheme deployment for "${caip2}" in registry snapshot`,
      'not-deployed',
    );
  }
  return newest.dep;
}

function encodeAssetFromRegistry(
  family: string,
  asset: Asset,
  adapter: AnyFamilyAdapter,
): Uint8Array | undefined {
  if (asset.standard === 'native' || asset.contract === null) {
    return undefined;
  }
  if (family === 'eip155') {
    return adapter.parseAddress(asset.contract);
  }
  if (family === 'solana') {
    const kind = asset.standard === 'token-2022' ? 'token-2022' : 'token';
    return encodeSolanaAssetTerm(kind, asset.contract);
  }
  if (family === 'sui') {
    return TEXT_ENCODER.encode(asset.contract);
  }
  return TEXT_ENCODER.encode(asset.contract);
}

function parseCustomAssetBytes(
  network: Network,
  input: CustomAssetInput,
  adapter: AnyFamilyAdapter,
): { readonly raw: Uint8Array | undefined; readonly decimals: number | undefined } {
  const decimals = input.decimals;
  if ('caip19' in input) {
    const slashIdx = input.caip19.indexOf('/');
    if (slashIdx === -1) {
      throw new SdkConfigError(`Invalid custom CAIP-19 asset: "${input.caip19}"`);
    }
    const netPart = input.caip19.slice(0, slashIdx);
    const assetPart = input.caip19.slice(slashIdx + 1);
    if (netPart !== network.caip2) {
      throw new SdkConfigError(
        `Custom CAIP-19 network "${netPart}" does not match target network "${network.caip2}"`,
      );
    }
    const colonIdx = assetPart.indexOf(':');
    if (colonIdx === -1) {
      throw new SdkConfigError(`Invalid custom CAIP-19 asset part: "${assetPart}"`);
    }
    const namespace = assetPart.slice(0, colonIdx);
    const reference = assetPart.slice(colonIdx + 1);
    if (namespace === 'slip44') {
      return { raw: undefined, decimals };
    }
    if (network.family === 'eip155') {
      return { raw: adapter.parseAddress(reference), decimals };
    }
    if (network.family === 'solana') {
      const kind = namespace === 'token-2022' ? 'token-2022' : 'token';
      return { raw: encodeSolanaAssetTerm(kind, reference), decimals };
    }
    if (network.family === 'sui') {
      let decodedRef: string;
      try {
        decodedRef = decodeURIComponent(reference);
      } catch {
        throw new SdkConfigError(`Malformed percent-encoding in custom Sui CAIP-19 asset: "${input.caip19}"`);
      }
      return { raw: TEXT_ENCODER.encode(decodedRef), decimals };
    }
    return { raw: TEXT_ENCODER.encode(reference), decimals };
  }

  // `{ address, decimals?, standard? }`
  const std = input.standard?.toLowerCase();
  if (network.family === 'eip155') {
    return { raw: adapter.parseAddress(input.address), decimals };
  }
  if (network.family === 'solana') {
    const kind = std === 'token-2022' ? 'token-2022' : 'token';
    return { raw: encodeSolanaAssetTerm(kind, input.address), decimals };
  }
  if (network.family === 'sui') {
    return { raw: TEXT_ENCODER.encode(input.address), decimals };
  }
  return { raw: TEXT_ENCODER.encode(input.address), decimals };
}

/**
 * Resolves an `AssetInput` (omitted native coin, registry symbol, CAIP-19 string, or permissionless
 * custom token object) into term `0x01` raw bytes and decimals (`D-140`, `D-174`).
 */
export function resolveAssetInput(
  network: Network,
  assetInput: AssetInput | undefined,
  registry: RegistryClient,
  adapter: AnyFamilyAdapter,
): ResolvedAssetTerm {
  const snapshot = registry.getSnapshot();
  const networkAssets = snapshot.assets.filter((a) => a.network === network.caip2);

  if (assetInput === undefined) {
    const nativeAsset = networkAssets.find((a) => a.standard === 'native' || a.contract === null);
    return {
      raw: undefined,
      decimals: nativeAsset?.decimals,
      registryAsset: nativeAsset,
    };
  }

  if (typeof assetInput === 'string') {
    // 1. Exact CAIP-19 match in registry
    const byId = registry.getAsset(assetInput);
    if (byId !== undefined) {
      if (byId.network !== network.caip2) {
        throw new SdkConfigError(
          `Asset "${assetInput}" belongs to "${byId.network}", not "${network.caip2}"`,
        );
      }
      return {
        raw: encodeAssetFromRegistry(network.family, byId, adapter),
        decimals: byId.decimals,
        registryAsset: byId,
      };
    }

    // 2. If it looks like a CAIP-19 string for a permissionless custom token (`<caip2>/<ns>:<ref>`)
    if (assetInput.includes('/')) {
      const custom = parseCustomAssetBytes(network, { caip19: assetInput }, adapter);
      return { raw: custom.raw, decimals: custom.decimals, registryAsset: undefined };
    }

    // 3. Symbol match on this network (case-insensitive)
    const upper = assetInput.toUpperCase();
    const bySymbol = networkAssets.find((a) => a.symbol.toUpperCase() === upper);
    if (bySymbol !== undefined) {
      return {
        raw: encodeAssetFromRegistry(network.family, bySymbol, adapter),
        decimals: bySymbol.decimals,
        registryAsset: bySymbol,
      };
    }

    throw new SdkConfigError(
      `Unknown asset symbol "${assetInput}" on "${network.caip2}". For unlisted custom tokens, pass { address, decimals? } or { caip19, decimals? } (D-174).`,
    );
  }

  // CustomAssetInput object — check if it happens to match a registry asset for default decimals
  if ('caip19' in assetInput) {
    const matched = registry.getAsset(assetInput.caip19);
    if (matched !== undefined && matched.network === network.caip2) {
      return {
        raw: encodeAssetFromRegistry(network.family, matched, adapter),
        decimals: assetInput.decimals ?? matched.decimals,
        registryAsset: matched,
      };
    }
  }
  const custom = parseCustomAssetBytes(network, assetInput, adapter);
  return { raw: custom.raw, decimals: custom.decimals, registryAsset: undefined };
}

function normalizeOrderSecret(secret: Uint8Array | string | undefined): Uint8Array | undefined {
  if (secret === undefined) return undefined;
  const bytes = typeof secret === 'string' ? TEXT_ENCODER.encode(secret) : secret;
  if (bytes.length < 32) {
    throw new SdkConfigError('orderSecret must be at least 32 bytes');
  }
  return bytes;
}

function encodeQuoteExpirySeconds(expiry: Date | number): Uint8Array {
  const sec = expiry instanceof Date ? Math.floor(expiry.getTime() / 1000) : expiry;
  if (!Number.isInteger(sec) || sec <= 0) {
    throw new SdkConfigError('quoteExpiry must be a positive Unix timestamp in seconds or Date');
  }
  return encodeMinimalBigUint(BigInt(sec));
}

/**
 * Local, transport-free v2 payment ID minter (`@zkpay/sdk/mint`, `SDK-09`, `D-174`).
 * Works offline for official registry assets and permissionless custom tokens with zero HTTP calls.
 */
export async function mintId(params: MintParams, context: MintContext): Promise<MintedId> {
  const snapshot = context.snapshot ?? getSnapshot();
  const registry = createRegistryClient(snapshot);
  const net = registry.getNetwork(params.network);
  if (net === undefined) {
    throw new SdkConfigError(`Unknown network "${params.network}" in registry snapshot`);
  }

  const adapterList = context.adapters ?? DEFAULT_LAUNCH_ADAPTERS;
  const adapterSet: AdapterSet = createAdapterSet(adapterList);
  const adapter = adapterSet.getByFamily(net.family);
  if (adapter === undefined) {
    throw new UnsupportedFamilyError(net.family);
  }
  const familyCode = adapter.code;

  let verifiedAnchor: VerifiedAnchor;
  if (context.anchorOverride !== undefined) {
    verifiedAnchor = context.anchorOverride;
  } else {
    const dep = resolveNewestActiveScheme(snapshot, net.caip2, net.family, context.scheme);
    const parsed = parseSchemeSlug(dep.scheme);
    if (parsed === null) {
      throw new UnsupportedSchemeError(net.family, context.scheme ?? 0);
    }
    verifiedAnchor = anchorFromRegistry(snapshot, net.family, parsed.version, net.caip2, adapterList);
  }

  const destBytes =
    typeof context.destination === 'string'
      ? adapter.parseAddress(context.destination)
      : context.destination.slice();

  const resolvedAsset = resolveAssetInput(net, params.asset, registry, adapter);

  const terms: Term[] = [];
  if (resolvedAsset.raw !== undefined) {
    terms.push({ tag: CORE_TERM_TAGS.asset, value: resolvedAsset.raw });
  }
  if (params.amount !== undefined) {
    const atomic = parseAmount(params.amount, resolvedAsset.decimals);
    terms.push({ tag: CORE_TERM_TAGS.amount, value: encodeMinimalBigUint(atomic) });
  }
  if (params.quoteExpiry !== undefined) {
    terms.push({
      tag: CORE_TERM_TAGS.quoteExpiry,
      value: encodeQuoteExpirySeconds(params.quoteExpiry),
    });
  }

  const secretBytes = normalizeOrderSecret(context.orderSecret);
  const nonce =
    secretBytes !== undefined && params.orderId !== undefined
      ? orderNonce(secretBytes, params.orderId)
      : randomNonce();

  const idText = encodeId({
    family: familyCode,
    scheme: verifiedAnchor.scheme,
    networkRef: verifiedAnchor.network,
    anchor: verifiedAnchor.anchor,
    destination: destBytes,
    nonce,
    terms,
  });

  const decoded = decodeId(idText);
  const deposit = await adapter.deriveDeposit(decoded, verifiedAnchor);
  const digHex = digestHex(decoded.payload);
  const ref = paymentRef(digest(decoded.payload));
  const checkoutOrigin = (context.checkoutOrigin ?? DEFAULT_CHECKOUT_ORIGIN).replace(/\/+$/, '');

  return {
    id: idText,
    digest: digHex,
    ref,
    deposit,
    checkoutUrl: `${checkoutOrigin}/p/${idText}`,
  };
}
