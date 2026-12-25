import { AddressError, toCaip19, type AnyFamilyAdapter, type AssetRef } from '@zkpay/core';
import { isValidAssetTerm } from '@zkpay/core/adapter-internal';
import { hexToBytes } from '@zkpay/core/bytes';
import type { Asset, Network, RegistryClient } from '@zkpay/registry';
import { SdkConfigError } from './errors.js';
import { assertOptions } from './options.js';

interface TokenDetails {
  /** For showing amounts. zkpay itself never converts one. */
  readonly decimals?: number;
  /** `'spl'` or `'token-2022'`, for a Solana token that zkpay does not list. */
  readonly standard?: string;
}

/** A token by its contract address, mint or coin type, or by its CAIP-19 id. */
export type CustomAssetInput = TokenDetails &
  ({ readonly address: string } | { readonly caip19: string });

/** A symbol such as `'USDC'`, a CAIP-19 id, or a token that zkpay does not list. */
export type AssetInput = string | CustomAssetInput;

/** An asset as zkpay lists it. */
export interface AssetInfo {
  /** The CAIP-19 id. */
  readonly id: string;
  readonly symbol: string;
  readonly decimals: number;
}

/** Where an asset is. The registry does not have to list the network. */
export type AssetNetwork = Pick<Network, 'caip2' | 'name' | 'networkRef'>;

type Token = Pick<AssetRef, 'caip19'> & { readonly raw: Uint8Array };

const CUSTOM_ASSET_OPTIONS = { address: true, caip19: true, decimals: true, standard: true } as const;
const CAIP19_RE = /^([^/]+)\/([^/:]+):(.+)$/;
const MOST_DECIMALS = 255;

function listAssets(registry: RegistryClient, network?: AssetNetwork): readonly Asset[] {
  const { assets } = registry.getSnapshot();
  return network === undefined ? assets : assets.filter((asset) => asset.network === network.caip2);
}

function formatSymbols(assets: readonly Asset[]): string {
  return [...new Set(assets.map(({ symbol }) => symbol))].join(', ');
}

export function unknownAssetError(
  asset: string,
  registry: RegistryClient,
  network?: AssetNetwork,
): SdkConfigError {
  const where = network === undefined ? '' : ` on ${network.name}`;
  const symbols = formatSymbols(listAssets(registry, network));
  const choices = symbols === '' ? '' : `. Use one of: ${symbols}`;
  return new SdkConfigError(`Unknown asset "${asset}"${where}${choices}`);
}

export function hasSymbol(asset: Asset, symbol: string): boolean {
  return asset.symbol.toUpperCase() === symbol.toUpperCase();
}

function toAssetId(
  { caip2, networkRef }: AssetNetwork,
  adapter: AnyFamilyAdapter,
  raw?: Uint8Array,
): string | undefined {
  return toCaip19(adapter.code, hexToBytes(networkRef), raw, { [networkRef.slice(2)]: caip2 });
}

function parseCaip19(
  caip19: string,
  { caip2 }: AssetNetwork,
): { readonly namespace: string; readonly reference: string } | undefined {
  const [, network, namespace, reference] = CAIP19_RE.exec(caip19) ?? [];
  if (network !== caip2 || namespace === undefined || reference === undefined) return undefined;
  try {
    return { namespace, reference: decodeURIComponent(reference) };
  } catch {
    return undefined;
  }
}

function parseStandard(
  standard: string | undefined,
  { name }: AssetNetwork,
  { tokenStandards }: AnyFamilyAdapter,
): string | undefined {
  const known = standard?.toLowerCase();
  if (known === undefined || Object.hasOwn(tokenStandards, known)) return known;
  const choices = Object.keys(tokenStandards).join(', ');
  throw new SdkConfigError(
    `Unknown token standard "${String(standard)}". On ${name}, use one of: ${choices}`,
  );
}

/** The token under each standard that it can have. None when no such token can exist. */
function findTokens(
  input: CustomAssetInput,
  network: AssetNetwork,
  adapter: AnyFamilyAdapter,
): readonly Token[] {
  const wanted = parseStandard(input.standard, network, adapter);
  const parsed =
    'address' in input
      ? { namespace: undefined, reference: input.address }
      : parseCaip19(input.caip19, network);
  if (parsed === undefined) return [];
  const { reference } = parsed;
  const standards = Object.entries(adapter.tokenStandards).filter(
    ([standard, namespace]) =>
      standard === (wanted ?? standard) && namespace === (parsed.namespace ?? namespace),
  );
  try {
    return standards
      .map(([standard, namespace]) => {
        const raw = adapter.encodeToken(reference, standard);
        const id = toAssetId(network, adapter, raw);
        return { raw, caip19: id ?? `${network.caip2}/${namespace}:${reference}` };
      })
      .filter(({ raw }) => isValidAssetTerm(adapter.code, raw));
  } catch (err: unknown) {
    if (err instanceof AddressError) return [];
    throw err;
  }
}

function toListedRef(
  { id, contract, standard, decimals, symbol }: Asset,
  adapter: AnyFamilyAdapter,
  claimed: TokenDetails = {},
): AssetRef {
  if (claimed.decimals !== undefined && claimed.decimals !== decimals) {
    throw new SdkConfigError(
      `${symbol} has ${String(decimals)} decimals here, not ${String(claimed.decimals)}`,
    );
  }
  if (claimed.standard !== undefined && claimed.standard.toLowerCase() !== standard) {
    throw new SdkConfigError(`The standard of ${symbol} is "${standard}", not "${claimed.standard}"`);
  }
  return {
    caip19: id,
    raw: contract === null ? null : adapter.encodeToken(contract, standard),
    decimals,
  };
}

function resolveCustomAsset(
  input: CustomAssetInput,
  network: AssetNetwork,
  registry: RegistryClient,
  adapter: AnyFamilyAdapter,
): AssetRef {
  const { decimals } = input;
  if (decimals !== undefined && !(Number.isInteger(decimals) && decimals >= 0 && decimals <= MOST_DECIMALS)) {
    throw new SdkConfigError('decimals must be a whole number, such as 6');
  }
  const written = 'address' in input ? input.address : input.caip19;
  const tokens = findTokens(input, network, adapter);
  const listed = [written, ...tokens.map(({ caip19 }) => caip19)]
    .map((id) => registry.getAsset(id))
    .find((asset) => asset?.network === network.caip2);
  if (listed !== undefined) return toListedRef(listed, adapter, input);
  if (written === toAssetId(network, adapter)) return { caip19: written, raw: null, decimals };

  const [token, ...others] = tokens;
  if (token === undefined) throw unknownAssetError(written, registry, network);
  if (others.length > 0) {
    throw new SdkConfigError(
      `zkpay does not list ${written}, so say which token standard it has. Set standard to ${Object.keys(adapter.tokenStandards).join(' or ')}`,
    );
  }
  return { ...token, decimals };
}

/** Finds an asset by its symbol, its CAIP-19 id or its address. An unknown one throws. */
export function resolveAsset(
  input: AssetInput,
  network: AssetNetwork,
  registry: RegistryClient,
  adapter: AnyFamilyAdapter,
): AssetRef {
  if ((input as AssetInput | undefined) === undefined) {
    const symbols = formatSymbols(listAssets(registry, network));
    throw new SdkConfigError(`asset is required. On ${network.name}, use one of: ${symbols}`);
  }
  if (typeof input !== 'string') {
    assertOptions('asset', input, CUSTOM_ASSET_OPTIONS);
    return resolveCustomAsset(input, network, registry, adapter);
  }
  if (input.includes('/')) return resolveCustomAsset({ caip19: input }, network, registry, adapter);
  const listed = listAssets(registry, network).find((asset) => hasSymbol(asset, input));
  if (listed === undefined) throw unknownAssetError(input, registry, network);
  return toListedRef(listed, adapter);
}

/** Looks a listed asset up, such as for its decimals. */
export function findAsset(
  input: string,
  network: AssetNetwork,
  registry: RegistryClient,
  adapter: AnyFamilyAdapter,
): AssetInfo {
  const listed = registry.getAsset(resolveAsset(input, network, registry, adapter).caip19);
  if (listed === undefined) throw unknownAssetError(input, registry, network);
  const { id, symbol, decimals } = listed;
  return { id, symbol, decimals };
}
