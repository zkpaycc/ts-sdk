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
  readonly getSchemeDeployment: (caip2: string, scheme: string) => SchemeDeployment | undefined;
  readonly listNetworks: (filter?: NetworkFilter) => Network[];
  readonly listWebhookSigners: (filter?: WebhookSignerFilter) => WebhookSigner[];
  readonly getSuiNetworkRefMap: () => Readonly<Record<string, string>>;
}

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

export function createRegistryClient(snapshot: Snapshot): RegistryClient {
  const { networks, assets, schemeDeployments, webhookSigners } = snapshot;
  const networkByCaip2 = indexBy(networks, ({ caip2 }) => caip2);
  const networkBySlug = new Map(
    networks.flatMap((network) => (network.slug === undefined ? [] : [[network.slug, network] as const])),
  );
  const networkByRef = indexBy(networks, ({ family, networkRef }) => joinKey(family, networkRef));
  const assetByKey = indexBy(assets, ({ id }) => assetKey(id));
  const nativeAssetByNetwork = indexBy(
    assets.filter(({ standard }) => standard === 'native'),
    ({ network }) => network,
  );
  const deploymentByKey = indexBy(schemeDeployments, ({ caip2, scheme }) => joinKey(caip2, scheme));
  const suiNetworkRefMap = Object.freeze(
    Object.fromEntries(
      networks
        .filter(({ family }) => family === 'sui')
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

  return {
    getSnapshot: () => snapshot,
    getNetwork: (caip2) => networkByCaip2.get(caip2),
    getNetworkBySlug: (slug) => networkBySlug.get(slug),
    getNetworkByRef: (family, ref) => networkByRef.get(joinKey(family, toPrefixedHex(ref))),
    getAsset: (assetId) => assetByKey.get(assetKey(assetId)),
    getNativeAsset: (caip2) => nativeAssetByNetwork.get(caip2),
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
    getSuiNetworkRefMap: () => suiNetworkRefMap,
  };
}
