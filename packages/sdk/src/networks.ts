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

const NAME_BY_ID: ReadonlyMap<string, string> = new Map(
  Object.entries(NETWORK_IDS).map(([name, caip2]) => [caip2, name]),
);

export type NetworkName = keyof typeof NETWORK_IDS;

/** A name such as `'base'`, or a CAIP-2 id such as `'eip155:8453'`. */
export type NetworkInput = NetworkName | (string & {});

export function toNetworkInput({ caip2 }: Network): string {
  return NAME_BY_ID.get(caip2) ?? caip2;
}

export function resolveNetwork(registry: RegistryClient, network: NetworkInput): Network {
  const caip2 = Object.hasOwn(NETWORK_IDS, network) ? NETWORK_IDS[network as NetworkName] : network;
  const found = registry.getNetwork(caip2);
  if (found === undefined) {
    const choices = registry.listNetworks().map(toNetworkInput).join(', ');
    throw new SdkConfigError(`Unknown network "${network}". Use one of: ${choices}`);
  }
  return found;
}
