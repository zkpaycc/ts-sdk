import { toCaip19, type AnyFamilyAdapter, type AssetRef, type DecodedId } from '@zkpay/core';
import { bytesToHex, hexToBytes } from '@zkpay/core/bytes';
import { SdkConfigError } from '@zkpay/sdk';
import { resolveAsset, type AssetInput, type AssetNetwork } from '@zkpay/sdk/mint';
import { usageError } from './errors.js';
import { REGISTRY } from './registry.js';

export type TokenRef = AssetRef & { readonly raw: Uint8Array };

export interface AssetSource {
  readonly id: DecodedId;
  readonly adapter: AnyFamilyAdapter;
  /** Where the money is, which is not always the network of the payment. */
  readonly network: AssetNetwork;
  readonly isNetworkOfPayment: boolean;
  /** Asks the chain which standard a token has, where the family has several. */
  readonly readTokenStandard?: ((token: string) => Promise<string | null>) | undefined;
}

function listAssets({ network }: AssetSource): readonly { readonly id: string; readonly symbol: string }[] {
  return REGISTRY.getSnapshot().assets.filter((asset) => asset.network === network.caip2);
}

function toRef({ adapter, network }: AssetSource, term?: Uint8Array): AssetRef {
  const { caip2, networkRef } = network;
  const names = { [networkRef.slice(2)]: caip2 };
  const caip19 = toCaip19(adapter.code, hexToBytes(networkRef), term, names) ?? `${caip2}/unknown`;
  return { caip19, raw: term ?? null, decimals: REGISTRY.getAsset(caip19)?.decimals };
}

async function toAssetInput(text: string, source: AssetSource): Promise<AssetInput> {
  const isListed = listAssets(source).some(
    ({ id, symbol }) => id === text || symbol.toUpperCase() === text.toUpperCase(),
  );
  if (isListed) return text;
  const token = text.includes('/') ? { caip19: text } : { address: text };
  const standard = await source.readTokenStandard?.(text.slice(text.lastIndexOf(':') + 1));
  return typeof standard === 'string' ? { ...token, standard } : token;
}

async function parseAsset(text: string, source: AssetSource): Promise<AssetRef> {
  const input = await toAssetInput(text, source);
  try {
    return resolveAsset(input, source.network, REGISTRY, source.adapter);
  } catch (err: unknown) {
    if (!(err instanceof SdkConfigError)) throw err;
    const symbols = listAssets(source).map(({ symbol }) => symbol);
    const choices = [...symbols, 'a token address', 'a CAIP-19 id'].join(', ');
    throw usageError(`Option --asset names no asset on ${source.network.name}. Use one of: ${choices}`);
  }
}

/** Two texts can name the same asset, so only the bytes that a payment id would have tell them apart. */
function withoutRepeats(assets: readonly AssetRef[]): readonly AssetRef[] {
  return [...new Map(assets.map((asset) => [asset.raw && bytesToHex(asset.raw), asset])).values()];
}

/**
 * The assets that `--asset` names, or else everything that can be known to be there: the native
 * coin, the asset of the payment and what zkpay lists on the network.
 */
export async function selectAssets(
  source: AssetSource,
  texts: readonly string[],
): Promise<readonly AssetRef[]> {
  if (texts.length > 0) {
    return withoutRepeats(await Promise.all(texts.map((text) => parseAsset(text, source))));
  }
  const { id, adapter, network, isNetworkOfPayment } = source;
  const { asset } = id.terms;
  return withoutRepeats([
    toRef(source),
    ...(asset === undefined || !isNetworkOfPayment ? [] : [toRef(source, asset)]),
    ...listAssets(source).map((listed) => resolveAsset(listed.id, network, REGISTRY, adapter)),
  ]);
}

/** The one token that a single token account can hold. */
export async function selectToken(
  source: AssetSource,
  texts: readonly string[],
): Promise<TokenRef> {
  const [text, ...others] = texts;
  const asset = text === undefined ? toRef(source, source.id.terms.asset) : await parseAsset(text, source);
  if (others.length > 0 || asset.raw === null) {
    throw usageError('--token-account needs one token. Name its mint with --asset');
  }
  return { ...asset, raw: asset.raw };
}
