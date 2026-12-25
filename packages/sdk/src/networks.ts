import { NETWORKS, type Network, type RegistryClient } from '@zkpay/registry';
import { SdkConfigError } from './errors.js';

const NETWORK_IDS = Object.freeze({
  ethereum: NETWORKS.ETHEREUM,
  base: NETWORKS.BASE,
  bnb: NETWORKS.BSC,
  solana: NETWORKS.SOLANA_MAINNET,
  sui: NETWORKS.SUI_MAINNET,
  sepolia: NETWORKS.SEPOLIA,
  'base-sepolia': NETWORKS.BASE_SEPOLIA,
  'bnb-testnet': NETWORKS.BSC_TESTNET,
  'solana-devnet': NETWORKS.SOLANA_DEVNET,
  'sui-testnet': NETWORKS.SUI_TESTNET,
} as const);

export type NetworkName = keyof typeof NETWORK_IDS;

/** A network name such as `'base'`, or the CAIP-2 id the API returns in `payment.network`. */
export type NetworkInput = NetworkName | (string & {});

/** Turns a network name into its CAIP-2 id. Any other text comes back unchanged. */
export function toNetworkId(network: NetworkInput): string {
  return Object.hasOwn(NETWORK_IDS, network) ? NETWORK_IDS[network as NetworkName] : network;
}

/** Finds a network by its name or CAIP-2 id. An unknown one throws and lists the names. */
export function resolveNetwork(registry: RegistryClient, network: NetworkInput): Network {
  const found = registry.getNetwork(toNetworkId(network));
  if (found === undefined) {
    throw new SdkConfigError(
      `Unknown network "${network}". Use one of: ${Object.keys(NETWORK_IDS).join(', ')}`,
    );
  }
  return found;
}
