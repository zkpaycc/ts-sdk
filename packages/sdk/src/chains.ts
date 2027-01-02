import { DEFAULT_LAUNCH_ADAPTERS } from '@zkpay/chains';
import {
  UnsupportedFamilyError,
  createAdapterSet,
  type AdapterSet,
  type AnyFamilyAdapter,
} from '@zkpay/core';
import {
  bundledRegistry,
  createRegistryClient,
  type Network,
  type RegistryClient,
  type Snapshot,
} from '@zkpay/registry';

export { DEFAULT_LAUNCH_ADAPTERS };

export interface Chains {
  readonly registry: RegistryClient;
  readonly adapters: AdapterSet;
}

export function mergeAdapters(
  extra: readonly AnyFamilyAdapter[] = [],
): readonly AnyFamilyAdapter[] {
  if (extra.length === 0) return DEFAULT_LAUNCH_ADAPTERS;
  const byCode = new Map(
    [...DEFAULT_LAUNCH_ADAPTERS, ...extra].map((adapter) => [adapter.code, adapter]),
  );
  return [...byCode.values()];
}

export function createChains(
  snapshot?: Snapshot,
  adapters: readonly AnyFamilyAdapter[] = DEFAULT_LAUNCH_ADAPTERS,
): Chains {
  const registry = snapshot === undefined ? bundledRegistry : createRegistryClient(snapshot);
  return { registry, adapters: createAdapterSet(adapters) };
}

export function adapterOn({ adapters }: Chains, { family }: Network): AnyFamilyAdapter {
  const adapter = adapters.getByFamily(family);
  if (adapter === undefined) throw new UnsupportedFamilyError(family);
  return adapter;
}
