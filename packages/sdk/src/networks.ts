import type { VerifiedAnchor } from '@zkpay/core';
import { NETWORKS, type Network, type RegistryClient } from '@zkpay/registry';
import { bytesEqual, hexToBytes } from './bytes.js';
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

function toNetworkId(network: NetworkInput): string {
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

/** An anchor from another network would create the payment there, not where the merchant asked. */
export function assertAnchorOverrideFits(network: Network, anchor: VerifiedAnchor): void {
  if (
    anchor.family !== network.family ||
    !bytesEqual(anchor.network, hexToBytes(network.networkRef))
  ) {
    throw new SdkConfigError(
      `The anchor override for ${network.name} belongs to another network`,
    );
  }
}
