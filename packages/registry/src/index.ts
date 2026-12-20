import { BUNDLED_SNAPSHOT, SNAPSHOT_SHA256, SPEC_REF } from './snapshot.gen.js';
import type {
  Asset,
  Explorer,
  Network,
  PublicRpcs,
  SchemeDeployment,
  Snapshot,
  WebhookSigner,
} from './types.gen.js';

export const REGISTRY_PACKAGE_NAME = '@zkpay/registry' as const;
export { SNAPSHOT_SHA256, SPEC_REF };

export type {
  Asset,
  Explorer,
  Network,
  PublicRpcs,
  SchemeDeployment,
  Snapshot,
  WebhookSigner,
};

/**
 * Typed CAIP-2 network constants for the v2.0 launch networks and testnets (`D-169`, `ARCH-04`).
 * Network inputs across `@zkpay/*` remain open `string`s so unlisted or future chains work without SDK edits.
 */
export const NETWORKS = Object.freeze({
  ETHEREUM: 'eip155:1',
  BASE: 'eip155:8453',
  ARBITRUM: 'eip155:42161',
  OPTIMISM: 'eip155:10',
  POLYGON: 'eip155:137',
  BSC: 'eip155:56',
  AVALANCHE: 'eip155:43114',
  LINEA: 'eip155:59144',
  SCROLL: 'eip155:534352',
  GNOSIS: 'eip155:100',
  MANTLE: 'eip155:5000',
  SONIC: 'eip155:146',
  OPBNB: 'eip155:204',
  CELO: 'eip155:42220',
  SEPOLIA: 'eip155:11155111',
  BASE_SEPOLIA: 'eip155:84532',
  BSC_TESTNET: 'eip155:97',
  ARBITRUM_SEPOLIA: 'eip155:421614',
  OPTIMISM_SEPOLIA: 'eip155:11155420',
  SOLANA_MAINNET: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
  SOLANA_DEVNET: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
  SUI_MAINNET: 'sui:mainnet',
  SUI_TESTNET: 'sui:testnet',
} as const);

export interface NetworkFilter {
  readonly family?: string;
  readonly scheme?: string;
  readonly status?: string;
}

export interface WebhookSignerFilter {
  readonly environment?: string;
  readonly status?: string;
}

export interface RegistryClient {
  getSnapshot(): Snapshot;
  getNetwork(caip2: string): Network | undefined;
  getNetworkByRef(family: string, ref: Uint8Array): Network | undefined;
  getAsset(assetId: string): Asset | undefined;
  getSchemeDeployment(caip2: string, scheme: string): SchemeDeployment | undefined;
  listNetworks(filter?: NetworkFilter): Network[];
  listWebhookSigners(filter?: WebhookSignerFilter): WebhookSigner[];
  getSuiNetworkRefMap(): Readonly<Record<string, string>>;
}

function bytesToPrefixedHex(bytes: Uint8Array): string {
  let out = '0x';
  for (const b of bytes) {
    out += b.toString(16).padStart(2, '0');
  }
  return out;
}

function normalizeAssetLookupKey(assetId: string): string {
  // Normalize EIP-55 checksummed ERC-20 addresses inside eip155:<chain>/erc20:0x... to lowercase
  // so checksummed and lowercase CAIP-19 spellings resolve to the same asset entry.
  const match = /^(eip155:[0-9]+\/erc20:)(0x[0-9a-fA-F]{40})$/.exec(assetId);
  if (match !== null && match[1] !== undefined && match[2] !== undefined) {
    return `${match[1]}${match[2].toLowerCase()}`;
  }
  return assetId;
}

/**
 * Builds an indexed, read-only, non-throwing `RegistryClient` over any valid `Snapshot`
 * (used both by the default bundled exports and by `api`'s `REGISTRY_OVERRIDE_PATH`).
 */
export function createRegistryClient(snapshot: Snapshot): RegistryClient {
  const networkByCaip2 = new Map<string, Network>();
  const networkByFamilyRef = new Map<string, Network>();
  const assetById = new Map<string, Asset>();
  const deploymentByKey = new Map<string, SchemeDeployment>();
  const deploymentsByNetwork = new Map<string, SchemeDeployment[]>();
  const suiRefMap: Record<string, string> = {};

  for (const net of snapshot.networks) {
    networkByCaip2.set(net.caip2, net);
    networkByFamilyRef.set(`${net.family}\0${net.networkRef.toLowerCase()}`, net);
    if (net.family === 'sui' && net.networkRef.startsWith('0x')) {
      suiRefMap[net.networkRef.slice(2).toLowerCase()] = net.caip2;
    }
  }

  for (const asset of snapshot.assets) {
    assetById.set(asset.id, asset);
    const normalized = normalizeAssetLookupKey(asset.id);
    if (normalized !== asset.id) {
      assetById.set(normalized, asset);
    }
    // Also index Sui raw (unencoded) coin spelling alongside percent-encoded CAIP-19 form (ARCH-04).
    if (asset.standard === 'sui-coin' && typeof asset.contract === 'string') {
      assetById.set(`${asset.network}/coin:${asset.contract}`, asset);
      assetById.set(`${asset.network}/coin:${encodeURIComponent(asset.contract)}`, asset);
    }
  }

  for (const dep of snapshot.schemeDeployments) {
    deploymentByKey.set(`${dep.caip2}\0${dep.scheme}`, dep);
    const existing = deploymentsByNetwork.get(dep.caip2);
    if (existing !== undefined) {
      existing.push(dep);
    } else {
      deploymentsByNetwork.set(dep.caip2, [dep]);
    }
  }

  const frozenSuiRefMap = Object.freeze(suiRefMap);

  return {
    getSnapshot(): Snapshot {
      return snapshot;
    },

    getNetwork(caip2: string): Network | undefined {
      if (typeof caip2 !== 'string' || caip2.length === 0) return undefined;
      return networkByCaip2.get(caip2);
    },

    getNetworkByRef(family: string, ref: Uint8Array): Network | undefined {
      if (typeof family !== 'string' || family.length === 0 || !(ref instanceof Uint8Array) || ref.length === 0) {
        return undefined;
      }
      return networkByFamilyRef.get(`${family}\0${bytesToPrefixedHex(ref)}`);
    },

    getAsset(assetId: string): Asset | undefined {
      if (typeof assetId !== 'string' || assetId.length === 0) return undefined;
      return assetById.get(assetId) ?? assetById.get(normalizeAssetLookupKey(assetId));
    },

    getSchemeDeployment(caip2: string, scheme: string): SchemeDeployment | undefined {
      if (typeof caip2 !== 'string' || typeof scheme !== 'string') return undefined;
      return deploymentByKey.get(`${caip2}\0${scheme}`);
    },

    listNetworks(filter?: NetworkFilter): Network[] {
      if (filter === undefined) {
        return snapshot.networks.slice();
      }
      return snapshot.networks.filter((net) => {
        if (filter.family !== undefined && net.family !== filter.family) {
          return false;
        }
        if (filter.scheme !== undefined || filter.status !== undefined) {
          const deps = deploymentsByNetwork.get(net.caip2) ?? [];
          const matchesDeployment = deps.some((dep) => {
            if (filter.scheme !== undefined && dep.scheme !== filter.scheme) return false;
            if (filter.status !== undefined && dep.status !== filter.status) return false;
            return true;
          });
          if (!matchesDeployment) {
            return false;
          }
        }
        return true;
      });
    },

    listWebhookSigners(filter?: WebhookSignerFilter): WebhookSigner[] {
      if (filter === undefined) {
        return snapshot.webhookSigners.slice();
      }
      return snapshot.webhookSigners.filter((signer) => {
        if (filter.environment !== undefined && signer.environment !== filter.environment) {
          return false;
        }
        if (filter.status !== undefined && signer.status !== filter.status) {
          return false;
        }
        return true;
      });
    },

    getSuiNetworkRefMap(): Readonly<Record<string, string>> {
      return frozenSuiRefMap;
    },
  };
}

const defaultClient = createRegistryClient(BUNDLED_SNAPSHOT);

/**
 * Sui 4-byte chain identifier (lowercase 8-hex) -> CAIP-2 map derived from the bundled snapshot,
 * ready to pass to `@zkpay/core`'s `toCaip2` / `fromCaip2` / `toCaip10` / `toCaip19` (`D-170`, `ID-07`).
 */
export const SUI_NETWORK_REF_MAP: Readonly<Record<string, string>> =
  defaultClient.getSuiNetworkRefMap();

export function getSnapshot(): Snapshot {
  return defaultClient.getSnapshot();
}

export function getNetwork(caip2: string): Network | undefined {
  return defaultClient.getNetwork(caip2);
}

export function getNetworkByRef(family: string, ref: Uint8Array): Network | undefined {
  return defaultClient.getNetworkByRef(family, ref);
}

export function getAsset(assetId: string): Asset | undefined {
  return defaultClient.getAsset(assetId);
}

export function getSchemeDeployment(caip2: string, scheme: string): SchemeDeployment | undefined {
  return defaultClient.getSchemeDeployment(caip2, scheme);
}

export function listNetworks(filter?: NetworkFilter): Network[] {
  return defaultClient.listNetworks(filter);
}

export function listWebhookSigners(filter?: WebhookSignerFilter): WebhookSigner[] {
  return defaultClient.listWebhookSigners(filter);
}
