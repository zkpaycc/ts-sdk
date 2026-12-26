import { createRegistryClient } from './client.js';
import { BUNDLED_SNAPSHOT } from './snapshot.js';

export {
  createRegistryClient,
  type NetworkFilter,
  type RegistryClient,
  type WebhookSignerFilter,
} from './client.js';
export { isDeployed, isOpen, isServed } from './deployments.js';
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

/** All registry data of this version. It is frozen: change a `structuredClone` of it instead. */
export const getSnapshot = bundled.getSnapshot;

/** The network with this CAIP-2 id, such as `eip155:8453`. */
export const getNetwork = bundled.getNetwork;

/** The network that a payment id names: its family and `fields.networkRef`. */
export const getNetworkByRef = bundled.getNetworkByRef;

/** The asset with this CAIP-19 id. An ERC-20 address matches in any case. */
export const getAsset = bundled.getAsset;

/** The contract of a scheme on a network, such as `getSchemeDeployment('eip155:8453', 'eip155/1')`. */
export const getSchemeDeployment = bundled.getSchemeDeployment;

/** Every network, or those that match the filter, such as `{ deployment: isOpen }`. */
export const listNetworks = bundled.listNetworks;

/** Every address that signs webhooks, or those that match the filter. */
export const listWebhookSigners = bundled.listWebhookSigners;

/** The CAIP-2 id of each Sui network by its chain identifier, which the CAIP functions of `@zkpay/core` need. */
export const SUI_NETWORK_REF_MAP = bundled.getSuiNetworkRefMap();
