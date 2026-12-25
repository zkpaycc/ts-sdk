import {
  familyNameByCode,
  toCaip19,
  toCaip2,
  type AnyFamilyAdapter,
  type AssetRef,
  type DecodedId,
} from '@zkpay/core';
import { encodeSolanaAssetTerm } from '@zkpay/sdk/solana';
import {
  SUI_NETWORK_REF_MAP,
  getAsset,
  getSnapshot,
  type Asset,
} from '@zkpay/registry';
import { getPublicRpcs } from '@zkpay/registry/public-rpcs';
import { RECOVER_EXIT_CODES, RecoverCliError } from './exit-codes.js';

const TEXT_ENCODER = new TextEncoder();

function encodeRegistryAssetRaw(
  family: string,
  asset: Asset,
  adapter: AnyFamilyAdapter,
): Uint8Array | null {
  if (asset.standard === 'native' || asset.contract === null) {
    return null;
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

const TOKEN_NAMESPACES: Readonly<Record<string, readonly string[]>> = {
  eip155: ['erc20'],
  solana: ['token', 'token-2022'],
  sui: ['coin'],
};

function parseAssetFlag(
  spec: string,
  family: string,
  caip2: string | undefined,
  nativeCaip19: string,
  adapter: AnyFamilyAdapter,
): AssetRef {
  const snapshot = getSnapshot();

  // 1. Direct registry match by CAIP-19 id
  const regById = getAsset(spec);
  if (regById !== undefined && (caip2 === undefined || regById.network === caip2)) {
    return {
      caip19: regById.id,
      raw: encodeRegistryAssetRaw(family, regById, adapter),
      decimals: regById.decimals,
    };
  }

  // 2. Symbol match on this network
  if (caip2 !== undefined && !spec.includes('/') && !spec.startsWith('0x')) {
    const upper = spec.toUpperCase();
    const regBySymbol = snapshot.assets.find(
      (a) => a.network === caip2 && a.symbol.toUpperCase() === upper,
    );
    if (regBySymbol !== undefined) {
      return {
        caip19: regBySymbol.id,
        raw: encodeRegistryAssetRaw(family, regBySymbol, adapter),
        decimals: regBySymbol.decimals,
      };
    }
  }

  // 3. Explicit CAIP-19 string for a custom/unlisted asset
  if (spec.includes('/')) {
    const slashIdx = spec.indexOf('/');
    const netPart = spec.slice(0, slashIdx);
    const assetPart = spec.slice(slashIdx + 1);
    if (caip2 !== undefined && netPart !== caip2) {
      throw new RecoverCliError(
        RECOVER_EXIT_CODES.USAGE,
        `--asset network "${netPart}" does not match payment ID network "${caip2}"`,
      );
    }
    const colonIdx = assetPart.indexOf(':');
    if (colonIdx === -1) {
      throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, `Invalid --asset CAIP-19: "${spec}"`);
    }
    const ns = assetPart.slice(0, colonIdx);
    const ref = assetPart.slice(colonIdx + 1);
    if (spec === nativeCaip19) {
      return { caip19: spec, raw: null, decimals: family === 'eip155' ? 18 : 9 };
    }
    if (TOKEN_NAMESPACES[family]?.includes(ns) !== true) {
      throw new RecoverCliError(
        RECOVER_EXIT_CODES.USAGE,
        `Invalid --asset "${spec}". The network's own coin is "${nativeCaip19}"`,
      );
    }
    try {
      if (family === 'eip155') {
        return { caip19: spec, raw: adapter.parseAddress(ref), decimals: 0 };
      }
      if (family === 'solana') {
        const kind = ns === 'token-2022' ? 'token-2022' : 'token';
        return { caip19: spec, raw: encodeSolanaAssetTerm(kind, ref), decimals: 0 };
      }
      if (family === 'sui') {
        const coinType = decodeURIComponent(ref);
        if (!coinType.includes('::')) throw new Error('a coin type looks like 0x...::module::NAME');
        return { caip19: spec, raw: TEXT_ENCODER.encode(coinType), decimals: 0 };
      }
    } catch (err) {
      throw new RecoverCliError(
        RECOVER_EXIT_CODES.USAGE,
        `Invalid --asset "${spec}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // 4. Raw contract/mint/coinType shorthand
  try {
    if (family === 'eip155') {
      const raw = adapter.parseAddress(spec);
      const netPrefix = caip2 ?? 'eip155:0';
      return {
        caip19: `${netPrefix}/erc20:${adapter.formatAddress(raw, new Uint8Array([1])).toLowerCase()}`,
        raw,
        decimals: 0,
      };
    }
    if (family === 'solana') {
      // Allow "token-2022:<mint>" or "<mint>" (classic SPL default)
      const isT22 = spec.startsWith('token-2022:');
      const mint = isT22 ? spec.slice('token-2022:'.length) : spec;
      const raw = encodeSolanaAssetTerm(isT22 ? 'token-2022' : 'token', mint);
      const netPrefix = caip2 ?? 'solana:unknown';
      return { caip19: `${netPrefix}/token:${mint}`, raw, decimals: 0 };
    }
    if (family === 'sui' && spec.includes('::')) {
      const netPrefix = caip2 ?? 'sui:unknown';
      return {
        caip19: `${netPrefix}/coin:${encodeURIComponent(spec)}`,
        raw: TEXT_ENCODER.encode(spec),
        decimals: 0,
      };
    }
  } catch (err) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.USAGE,
      `Invalid --asset "${spec}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  throw new RecoverCliError(
    RECOVER_EXIT_CODES.USAGE,
    `Could not resolve --asset "${spec}" for family "${family}"`,
  );
}

function resolvePaymentIdAsset(
  decoded: DecodedId,
  adapter: AnyFamilyAdapter,
): AssetRef | undefined {
  const { asset } = decoded.terms;
  if (asset === undefined) {
    return undefined;
  }
  const { family, networkRef } = decoded.fields;
  const caip19 =
    toCaip19(family, networkRef, asset, SUI_NETWORK_REF_MAP) ??
    `${familyNameByCode(family) ?? adapter.family}:custom/asset`;
  return { caip19, raw: asset, decimals: getAsset(caip19)?.decimals ?? 0 };
}

/**
 * Resolves the list of `AssetRef`s to read/sweep for a decoded payment ID:
 * - If `--asset` flags were explicitly passed, uses those.
 * - Otherwise includes the network's registry assets (native + USDC + USDT) PLUS always the ID's
 *   own asset term (supporting permissionless custom tokens and local/private chain IDs, `D-174`).
 */
export function resolveRecoverAssets(
  decoded: DecodedId,
  adapter: AnyFamilyAdapter,
  assetFlags: readonly string[],
): AssetRef[] {
  const family = familyNameByCode(decoded.fields.family) ?? adapter.family;
  const caip2 = toCaip2(decoded.fields.family, decoded.fields.networkRef, SUI_NETWORK_REF_MAP);

  const nativeCaip19 =
    toCaip19(decoded.fields.family, decoded.fields.networkRef, undefined, SUI_NETWORK_REF_MAP) ??
    `${family}:custom/slip44:0`;

  if (assetFlags.length > 0) {
    return assetFlags.map((spec) => parseAssetFlag(spec, family, caip2, nativeCaip19, adapter));
  }

  const out: AssetRef[] = [];
  const seen = new Set<string>();
  const addUnique = (ref: AssetRef): void => {
    const key = ref.caip19.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(ref);
    }
  };

  // Always include native coin for this chain (works even on localnet/anvil chain IDs not in registry)
  const regNative = getAsset(nativeCaip19);
  addUnique({
    caip19: nativeCaip19,
    raw: null,
    decimals: regNative?.decimals ?? (family === 'eip155' ? 18 : 9),
  });

  // Always include the payment ID's own asset term (even when unlisted/custom, D-174)
  const idAsset = resolvePaymentIdAsset(decoded, adapter);
  if (idAsset !== undefined) {
    addUnique(idAsset);
  }

  // Add registry assets on this network (USDC, USDT, etc.)
  if (caip2 !== undefined) {
    const snapshot = getSnapshot();
    for (const a of snapshot.assets) {
      if (a.network !== caip2) continue;
      addUnique({
        caip19: a.id,
        raw: encodeRegistryAssetRaw(family, a, adapter),
        decimals: a.decimals,
      });
    }
  }

  return out;
}

export function isSuiGraphqlUrl(url: string): boolean {
  return /\/graphql\/?(\?|$)/.test(url);
}

/** Leaves out Sui GraphQL URLs, because a Sui sweep needs gRPC and a gRPC URL serves every command. */
export function formatRpcSuggestions(caip2: string | undefined): readonly string[] {
  const urls = (caip2 !== undefined ? getPublicRpcs(caip2) : []).filter((url) => !isSuiGraphqlUrl(url));
  if (urls.length === 0) return [];
  return [
    'Keyless public RPC suggestions (choose one explicitly or pass your own RPC):',
    ...urls.map((url) => `  --rpc ${url}`),
  ];
}

export type TokenAssetRef = AssetRef & { readonly raw: Uint8Array };

/**
 * Resolves the one token a `--token-account` sweep moves: the single `--asset` when passed,
 * otherwise the asset of the payment ID.
 */
export function resolveSingleToken(
  decoded: DecodedId,
  adapter: AnyFamilyAdapter,
  assetFlags: readonly string[],
): TokenAssetRef {
  const [asset, ...rest] =
    assetFlags.length > 0
      ? resolveRecoverAssets(decoded, adapter, assetFlags)
      : [resolvePaymentIdAsset(decoded, adapter)];
  if (asset === undefined || asset.raw === null || rest.length > 0) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.USAGE,
      '--token-account needs one token: pass --asset once with its mint',
    );
  }
  return { ...asset, raw: asset.raw };
}

/**
 * Formats keyless public fallback RPC hints from `@zkpay/registry/public-rpcs` (`D-170`) when
 * `--rpc` is omitted. Never selects an RPC silently.
 */
export function formatMissingRpcMessage(caip2: string | undefined): string {
  const suggestions = formatRpcSuggestions(caip2);
  if (suggestions.length === 0) {
    return 'Missing required --rpc <url> option. Pass any RPC URL for the target network.';
  }
  return [
    `Missing required --rpc <url> option for ${caip2 ?? 'this network'}.`,
    ...suggestions,
  ].join('\n');
}
