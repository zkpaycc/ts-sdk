import {
  AddressError,
  UnsupportedFamilyError,
  type AnyFamilyAdapter,
} from '@zkpay/core';
import { bytesEqual, hexToBytes } from '@zkpay/core/bytes';
import type { Snapshot } from '@zkpay/registry';
import { createChains, mergeAdapters } from './chains.js';
import type { NetworkInput } from './networks.js';

export interface AddressOptions {
  readonly snapshot?: Snapshot | undefined;
  readonly adapters?: readonly AnyFamilyAdapter[] | undefined;
}

function resolveAdapterAndNetwork(
  networkOrFamily: NetworkInput,
  options: AddressOptions = {},
): { readonly adapter: AnyFamilyAdapter; readonly networkRef: Uint8Array } {
  const chains = createChains(options.snapshot, mergeAdapters(options.adapters));
  const { registry, adapters } = chains;
  const network =
    registry.getNetwork(networkOrFamily) ?? registry.getNetworkBySlug(networkOrFamily);
  if (network !== undefined) {
    const adapter = adapters.getByFamily(network.family);
    if (adapter === undefined) throw new UnsupportedFamilyError(network.family);
    return { adapter, networkRef: hexToBytes(network.networkRef) };
  }
  const adapter = adapters.getByFamily(networkOrFamily);
  if (adapter !== undefined) {
    const first = registry.listNetworks({ family: adapter.family })[0];
    return { adapter, networkRef: first === undefined ? new Uint8Array() : hexToBytes(first.networkRef) };
  }
  throw new UnsupportedFamilyError(networkOrFamily);
}

export function normalizeAddress(
  networkOrFamily: NetworkInput,
  address: string,
  options?: AddressOptions,
): string {
  const { adapter, networkRef } = resolveAdapterAndNetwork(networkOrFamily, options);
  return adapter.formatAddress(adapter.parseAddress(address, networkRef), networkRef);
}

export function isSameAddress(
  networkOrFamily: NetworkInput,
  a: string,
  b: string,
  options?: AddressOptions,
): boolean {
  const { adapter, networkRef } = resolveAdapterAndNetwork(networkOrFamily, options);
  try {
    return bytesEqual(adapter.parseAddress(a, networkRef), adapter.parseAddress(b, networkRef));
  } catch (err: unknown) {
    if (err instanceof AddressError) return false;
    throw err;
  }
}
