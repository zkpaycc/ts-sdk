import type { Asset, Network, SchemeDeployment, Snapshot, WebhookSigner } from './types.gen.js';

export interface NetworkFilter {
  readonly family?: string;
  readonly scheme?: string;
  readonly status?: string;
  readonly deployment?: (deployment: SchemeDeployment) => boolean;
}

export interface WebhookSignerFilter {
  readonly environment?: string;
  readonly status?: string;
}

export interface RegistryClient {
  readonly getSnapshot: () => Snapshot;
  readonly getNetwork: (caip2: string) => Network | undefined;
  readonly getNetworkBySlug: (slug: string) => Network | undefined;
  readonly getNetworkByRef: (family: string, ref: Uint8Array) => Network | undefined;
  readonly getAsset: (assetId: string) => Asset | undefined;
  readonly getNativeAsset: (caip2: string) => Asset | undefined;
  readonly listAssets: (network?: string) => readonly Asset[];
  readonly getSchemeDeployment: (caip2: string, scheme: string) => SchemeDeployment | undefined;
  readonly listNetworks: (filter?: NetworkFilter) => Network[];
  readonly listWebhookSigners: (filter?: WebhookSignerFilter) => WebhookSigner[];
  readonly getNetworkRefMap: () => Readonly<Record<string, string>>;
  readonly getExplorerTxUrl: (network: Network | string, txHash: string) => string | undefined;
  readonly getExplorerAddressUrl: (network: Network | string, address: string) => string | undefined;
}

const PURE_CAIP2_FAMILIES = new Set(['eip155', 'tron', 'solana', 'tvm', 'near']);

function indexBy<T>(items: readonly T[], key: (item: T) => string): ReadonlyMap<string, T> {
  return new Map(items.map((item) => [key(item), item]));
}

function joinKey(...parts: readonly string[]): string {
  return parts.join('\0');
}

function toPrefixedHex(bytes: Uint8Array): string {
  return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

function assetKey(assetId: string): string {
  if (/^eip155:\d+\/erc20:0x[0-9a-fA-F]{40}$/.test(assetId)) return assetId.toLowerCase();
  return assetId.replaceAll(/%([0-7][0-9a-f])/gi, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

function matches(value: string, wanted: string | undefined): boolean {
  return wanted === undefined || value === wanted;
}

function formatExplorerUrl(
  network: Network | undefined,
  kind: 'tx' | 'address',
  value: string,
): string | undefined {
  const explorer = network?.explorers[0];
  if (explorer === undefined) return undefined;
  const base = explorer.base.replace(/\/+$/, '');
  const template = kind === 'tx' ? explorer.tx : explorer.address;
  const placeholder = kind === 'tx' ? '{hash}' : '{address}';
  return `${base}${template.replace(placeholder, value)}`;
}

export function createRegistryClient(snapshot: Snapshot): RegistryClient {
  const { networks, assets, schemeDeployments, webhookSigners } = snapshot;
  const networkByCaip2 = indexBy(networks, ({ caip2 }) => caip2);
  const networkBySlug = indexBy(networks, ({ slug }) => slug);
  const networkByRef = indexBy(networks, ({ family, networkRef }) => joinKey(family, networkRef));
  const assetByKey = indexBy(assets, ({ id }) => assetKey(id));
  const nativeAssetByNetwork = indexBy(
    assets.filter(({ standard }) => standard === 'native'),
    ({ network }) => network,
  );
  const deploymentByKey = indexBy(schemeDeployments, ({ caip2, scheme }) => joinKey(caip2, scheme));
  const networkRefMap = Object.freeze(
    Object.fromEntries(
      networks
        .filter(({ family }) => !PURE_CAIP2_FAMILIES.has(family))
        .map(({ networkRef, caip2 }) => [networkRef.slice('0x'.length), caip2]),
    ),
  );

  const hasDeployment = (
    { caip2 }: Network,
    { scheme, status, deployment: isWanted = () => true }: NetworkFilter,
  ): boolean =>
    schemeDeployments.some(
      (deployment) =>
        deployment.caip2 === caip2 &&
        matches(deployment.scheme, scheme) &&
        matches(deployment.status, status) &&
        isWanted(deployment),
    );

  const resolveNetwork = (network: Network | string): Network | undefined =>
    typeof network === 'string' ? networkByCaip2.get(network) : network;

  return {
    getSnapshot: () => snapshot,
    getNetwork: (caip2) => networkByCaip2.get(caip2),
    getNetworkBySlug: (slug) => networkBySlug.get(slug),
    getNetworkByRef: (family, ref) => networkByRef.get(joinKey(family, toPrefixedHex(ref))),
    getAsset: (assetId) => assetByKey.get(assetKey(assetId)),
    getNativeAsset: (caip2) => nativeAssetByNetwork.get(caip2),
    listAssets: (network) =>
      network === undefined ? assets.slice() : assets.filter((asset) => asset.network === network),
    getSchemeDeployment: (caip2, scheme) => deploymentByKey.get(joinKey(caip2, scheme)),
    listNetworks: (filter = {}) => {
      const { scheme, status, deployment } = filter;
      const needsDeployment = [scheme, status, deployment].some((wanted) => wanted !== undefined);
      return networks.filter(
        (network) =>
          matches(network.family, filter.family) &&
          (!needsDeployment || hasDeployment(network, filter)),
      );
    },
    listWebhookSigners: (filter = {}) =>
      webhookSigners.filter(
        (signer) =>
          matches(signer.environment, filter.environment) && matches(signer.status, filter.status),
      ),
    getNetworkRefMap: () => networkRefMap,
    getExplorerTxUrl: (network, txHash) => formatExplorerUrl(resolveNetwork(network), 'tx', txHash),
    getExplorerAddressUrl: (network, address) =>
      formatExplorerUrl(resolveNetwork(network), 'address', address),
  };
}
