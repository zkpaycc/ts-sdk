import { createRegistryClient } from './client.js';
import { BUNDLED_SNAPSHOT } from './snapshot.js';

export {
  createRegistryClient,
  type NetworkFilter,
  type RegistryClient,
  type WebhookSignerFilter,
} from './client.js';
export { activeAnchors, isDeployed, isOpen, isServed } from './deployments.js';
export { DEFAULT_ENDPOINTS } from './endpoints.js';
export { NETWORKS } from './networks.js';
export { SNAPSHOT_SHA256, SPEC_REF } from './snapshot.js';
export type {
  Asset,
  Explorer,
  Network,
  SchemeDeployment,
  Snapshot,
  WebhookSigner,
} from './types.gen.js';

/** The registry this version ships with. Building a client indexes all of it, so share this one. */
export const bundledRegistry = createRegistryClient(BUNDLED_SNAPSHOT);

export const getSnapshot = bundledRegistry.getSnapshot;

export const getNetwork = bundledRegistry.getNetwork;

export const getNetworkBySlug = bundledRegistry.getNetworkBySlug;

export const getNetworkByRef = bundledRegistry.getNetworkByRef;

export const getAsset = bundledRegistry.getAsset;

export const getNativeAsset = bundledRegistry.getNativeAsset;

export const listAssets = bundledRegistry.listAssets;

export const getSchemeDeployment = bundledRegistry.getSchemeDeployment;

export const listNetworks = bundledRegistry.listNetworks;

export const listWebhookSigners = bundledRegistry.listWebhookSigners;

export const NETWORK_REF_MAP = bundledRegistry.getNetworkRefMap();

export const getExplorerTxUrl = bundledRegistry.getExplorerTxUrl;

export const getExplorerAddressUrl = bundledRegistry.getExplorerAddressUrl;
