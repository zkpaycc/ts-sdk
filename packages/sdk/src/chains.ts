import {
  UnsupportedFamilyError,
  createAdapterSet,
  type AdapterSet,
  type AnyFamilyAdapter,
} from '@zkpay/core';
import {
  createRegistryClient,
  getSnapshot,
  type Network,
  type RegistryClient,
  type Snapshot,
} from '@zkpay/registry';
import { eip155Adapter } from './evm/index.js';
import { solanaAdapter } from './solana/index.js';
import { suiAdapter } from './sui/index.js';

/** The adapters of the launched chains. None of them loads a chain library. */
export const DEFAULT_LAUNCH_ADAPTERS: readonly AnyFamilyAdapter[] = Object.freeze([
  eip155Adapter,
  solanaAdapter,
  suiAdapter,
]);

/** The networks and contracts that a registry lists, and the adapters that can work with them. */
export interface Chains {
  readonly registry: RegistryClient;
  readonly adapters: AdapterSet;
}

export function createChains(
  snapshot: Snapshot = getSnapshot(),
  adapters: readonly AnyFamilyAdapter[] = DEFAULT_LAUNCH_ADAPTERS,
): Chains {
  return { registry: createRegistryClient(snapshot), adapters: createAdapterSet(adapters) };
}

export function adapterOn({ adapters }: Chains, { family }: Network): AnyFamilyAdapter {
  const adapter = adapters.getByFamily(family);
  if (adapter === undefined) throw new UnsupportedFamilyError(family);
  return adapter;
}
