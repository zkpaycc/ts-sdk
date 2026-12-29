import { createRegistryClient } from './client.js';
import { BUNDLED_SNAPSHOT } from './snapshot.js';

export {
  createRegistryClient,
  type NetworkFilter,
  type RegistryClient,
  type WebhookSignerFilter,
} from './client.js';
export { isDeployed, isOpen, isServed } from './deployments.js';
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

const bundled = createRegistryClient(BUNDLED_SNAPSHOT);

export const getSnapshot = bundled.getSnapshot;

export const getNetwork = bundled.getNetwork;

export const getNetworkBySlug = bundled.getNetworkBySlug;

export const getNetworkByRef = bundled.getNetworkByRef;

export const getAsset = bundled.getAsset;

export const getNativeAsset = bundled.getNativeAsset;

export const getSchemeDeployment = bundled.getSchemeDeployment;

export const listNetworks = bundled.listNetworks;

export const listWebhookSigners = bundled.listWebhookSigners;

export const SUI_NETWORK_REF_MAP = bundled.getSuiNetworkRefMap();
