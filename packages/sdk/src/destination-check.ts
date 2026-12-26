import type { DestinationCheck } from '@zkpay/core';
import { hexToBytes } from '@zkpay/core/bytes';
import { adapterOn } from './chains.js';
import { walletOn } from './destinations.js';
import type { Merchant } from './merchant.js';
import { resolveNetwork, type NetworkInput } from './networks.js';

/** Asks the chain whether a wallet can take the network's own coin. */
export async function checkDestination(
  { chains, wallets, readers }: Merchant,
  networkInput: NetworkInput,
  address?: string,
): Promise<DestinationCheck> {
  const network = resolveNetwork(chains.registry, networkInput);
  const adapter = adapterOn(chains, network);
  const destination =
    address === undefined ? walletOn(wallets, network) : adapter.parseAddress(address);
  const reader = readers.readerOn(network, adapter);
  if (reader === undefined) return { status: 'unchecked', reason: 'reader-failed' };
  return adapter.checkDestination(destination, hexToBytes(network.networkRef), reader);
}
