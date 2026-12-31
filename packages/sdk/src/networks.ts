import type { Network, RegistryClient } from '@zkpay/registry';
import { SdkConfigError } from './errors.js';

export type NetworkName =
  | 'ethereum'
  | 'base'
  | 'bnb'
  | 'solana'
  | 'sui'
  | 'sepolia'
  | 'base-sepolia'
  | 'bnb-testnet'
  | 'solana-devnet'
  | 'sui-testnet';

/** A network name such as `'base'`, or the CAIP-2 id the API returns in `payment.network`. */
export type NetworkInput = NetworkName | (string & {});

/** Finds a network by its registry slug or CAIP-2 id. An unknown one throws and lists the choices. */
export function resolveNetwork(registry: RegistryClient, network: NetworkInput): Network {
  const found = registry.getNetworkBySlug(network) ?? registry.getNetwork(network);
  if (found === undefined) {
    const choices = registry.listNetworks().map(({ slug }) => slug).join(', ');
    throw new SdkConfigError(`Unknown network "${network}". Use one of: ${choices}`);
  }
  return found;
}
