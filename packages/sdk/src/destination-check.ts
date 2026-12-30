import type { DestinationCheck } from '@zkpay/core';
import { hexToBytes } from '@zkpay/core/bytes';
import { adapterOn } from './chains.js';
import { SdkConfigError } from './errors.js';
import type { Merchant } from './merchant.js';
import { resolveNetwork, type NetworkInput } from './networks.js';

export async function checkDestination(
  { chains, readers }: Merchant,
  networkInput: NetworkInput,
  address: string,
): Promise<DestinationCheck> {
  if (typeof address !== 'string' || address.trim() === '') {
    throw new SdkConfigError('checkDestination requires a non-empty address');
  }
  const network = resolveNetwork(chains.registry, networkInput);
  const adapter = adapterOn(chains, network);
  const destination = adapter.parseAddress(address);
  const reader = readers.readerOn(network, adapter);
  if (reader === undefined) return { status: 'unchecked', reason: 'reader-failed' };
  return adapter.checkDestination(destination, hexToBytes(network.networkRef), reader);
}
