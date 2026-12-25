import {
  AddressError,
  CORE_TERM_TAGS,
  UnsupportedAnchorError,
  UnsupportedFamilyError,
  UnsupportedSchemeError,
  createAdapterSet,
  decodeId,
  digest,
  digestHex,
  encodeId,
  paymentRef,
  randomNonce,
  type AdapterSet,
  type AnyFamilyAdapter,
  type Deposit,
  type SchemeConstants,
  type Term,
  type VerifiedAnchor,
} from '@zkpay/core';
import { isValidAssetTerm, issueVerifiedAnchor } from '@zkpay/core/adapter-internal';
import {
  eip155Adapter,
  schemeConstants as evmSchemeConstants,
} from './evm/index.js';
import {
  encodeSolanaAssetTerm,
  schemeConstants as solanaSchemeConstants,
  solanaAdapter,
} from './solana/index.js';
import {
  schemeConstants as suiSchemeConstants,
  suiAdapter,
} from './sui/index.js';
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
  toAtomicAmount,
  type AmountInput,
} from './amounts.js';
import { bytesEqual, hexToBytes } from './bytes.js';
import { SdkConfigError } from './errors.js';
import { assertAnchorOverrideFits, resolveNetwork, type NetworkInput } from './networks.js';
import { unknownAssetError } from './terms.js';

export { resolveNetwork, type NetworkInput, type NetworkName } from './networks.js';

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
  /** A name such as `'base'` or `'solana'`, or a CAIP-2 id. */
  readonly network: NetworkInput;
  /**
   * What the customer pays with: a symbol such as `'USDC'` or `'ETH'`, a CAIP-19 id, or
   * `{ address, decimals }` for a token zkpay does not list.
   */
  readonly asset: AssetInput;
  /**
   * In the asset's smallest unit: 25 USDC is `'25000000'` on Base, but `'25000000000000000000'` on
   * BNB Chain, where USDC has 18 decimals. Leave it out to accept any amount.
   */
  readonly amount?: AmountInput;
  /** When the price stops being valid, as a `Date` or Unix seconds. */
  readonly quoteExpiry?: Date | number;
}

export interface MintContext {
  /** The wallet that receives the money, on the payment's network. */
  readonly destination: string | Uint8Array;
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

function openNetworkNames(snapshot: Snapshot): readonly string[] {
  const open = new Set(
    snapshot.schemeDeployments.filter((dep) => dep.status === 'active').map((dep) => dep.caip2),
  );
  return snapshot.networks.filter((net) => open.has(net.caip2)).map((net) => net.name);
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
    const networkName = snapshot.networks.find((net) => net.caip2 === caip2)?.name ?? caip2;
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
      `This version of @zkpay/sdk cannot create payments on ${networkName} yet. Networks that are open: ${openNetworkNames(snapshot).join(', ')}`,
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

/** The token namespaces of CAIP-19 ids. The first is the default for `{ address }`. */
const TOKEN_NAMESPACES: Readonly<Record<string, readonly [string, ...string[]]>> = Object.freeze({
  eip155: ['erc20'],
  solana: ['token', 'token-2022'],
  sui: ['coin'],
});
const NAMESPACE_BY_STANDARD: Readonly<Record<string, string>> = Object.freeze({
  spl: 'token',
  'sui-coin': 'coin',
});

interface TokenId {
  readonly namespace: string;
  readonly reference: string;
}

function toTokenId(network: Network, input: CustomAssetInput): TokenId | undefined {
  if ('address' in input) {
    const standard = input.standard?.toLowerCase() ?? TOKEN_NAMESPACES[network.family]?.[0] ?? '';
    return { namespace: NAMESPACE_BY_STANDARD[standard] ?? standard, reference: input.address };
  }
  const prefix = `${network.caip2}/`;
  if (!input.caip19.startsWith(prefix)) return undefined;
  const match = /^([^:]+):(.+)$/.exec(input.caip19.slice(prefix.length));
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  return { namespace: match[1], reference: match[2] };
}

function encodeTokenId(
  network: Network,
  { namespace, reference }: TokenId,
  adapter: AnyFamilyAdapter,
): Uint8Array | undefined {
  const allowed = TOKEN_NAMESPACES[network.family];
  if (namespace === 'slip44' || (allowed !== undefined && !allowed.includes(namespace))) {
    return undefined;
  }
  try {
    if (network.family === 'eip155') return adapter.parseAddress(reference);
    if (network.family === 'solana') {
      return encodeSolanaAssetTerm(namespace === 'token-2022' ? 'token-2022' : 'token', reference);
    }
    if (network.family === 'sui') return TEXT_ENCODER.encode(decodeURIComponent(reference));
  } catch (err) {
    if (err instanceof AddressError || err instanceof URIError) return undefined;
    throw err;
  }
  return TEXT_ENCODER.encode(reference);
}

/** Encodes a token that is not in the registry, or gives `undefined` for one that cannot exist. */
function encodeCustomToken(
  network: Network,
  input: CustomAssetInput,
  adapter: AnyFamilyAdapter,
): Uint8Array | undefined {
  const tokenId = toTokenId(network, input);
  if (tokenId === undefined) return undefined;
  const raw = encodeTokenId(network, tokenId, adapter);
  return raw !== undefined && isValidAssetTerm(adapter.code, raw) ? raw : undefined;
}

/** Finds an asset by its CAIP-19 id, or by its symbol when the merchant wrote a plain string. */
function findListedAsset(
  networkAssets: readonly Asset[],
  registry: RegistryClient,
  assetInput: AssetInput,
  id: string,
): Asset | undefined {
  const byId = registry.getAsset(id);
  if (byId !== undefined) return networkAssets.find((a) => a.id === byId.id);
  if (typeof assetInput !== 'string') return undefined;
  return networkAssets.find((a) => a.symbol.toUpperCase() === assetInput.toUpperCase());
}

/**
 * Resolves an `AssetInput` (registry symbol, CAIP-19 string, or permissionless
 * custom token object) into term `0x01` raw bytes and decimals (`D-140`, `D-174`).
 */
export function resolveAssetInput(
  network: Network,
  assetInput: AssetInput,
  registry: RegistryClient,
  adapter: AnyFamilyAdapter,
): ResolvedAssetTerm {
  const snapshot = registry.getSnapshot();
  const networkAssets = snapshot.assets.filter((a) => a.network === network.caip2);

  if ((assetInput as AssetInput | undefined) === undefined) {
    const symbols = networkAssets.map((a) => a.symbol).join(', ');
    throw new SdkConfigError(`asset is required. On ${network.name}, use one of: ${symbols}`);
  }

  const input = typeof assetInput === 'string' ? { caip19: assetInput } : assetInput;
  const listed =
    'caip19' in input ? findListedAsset(networkAssets, registry, assetInput, input.caip19) : undefined;
  if (listed !== undefined) {
    return {
      raw: encodeAssetFromRegistry(network.family, listed, adapter),
      decimals: input.decimals ?? listed.decimals,
      registryAsset: listed,
    };
  }

  const raw = encodeCustomToken(network, input, adapter);
  if (raw === undefined) {
    throw unknownAssetError('caip19' in input ? input.caip19 : input.address, snapshot, network);
  }
  return { raw, decimals: input.decimals, registryAsset: undefined };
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
  const net = resolveNetwork(registry, params.network);

  const adapterList = context.adapters ?? DEFAULT_LAUNCH_ADAPTERS;
  const adapterSet: AdapterSet = createAdapterSet(adapterList);
  const adapter = adapterSet.getByFamily(net.family);
  if (adapter === undefined) {
    throw new UnsupportedFamilyError(net.family);
  }
  const familyCode = adapter.code;

  let verifiedAnchor: VerifiedAnchor;
  if (context.anchorOverride !== undefined) {
    assertAnchorOverrideFits(net, context.anchorOverride);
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
    terms.push({
      tag: CORE_TERM_TAGS.amount,
      value: encodeMinimalBigUint(toAtomicAmount(params.amount)),
    });
  }
  if (params.quoteExpiry !== undefined) {
    terms.push({
      tag: CORE_TERM_TAGS.quoteExpiry,
      value: encodeQuoteExpirySeconds(params.quoteExpiry),
    });
  }

  const idText = encodeId({
    family: familyCode,
    scheme: verifiedAnchor.scheme,
    networkRef: verifiedAnchor.network,
    anchor: verifiedAnchor.anchor,
    destination: destBytes,
    nonce: randomNonce(),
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
