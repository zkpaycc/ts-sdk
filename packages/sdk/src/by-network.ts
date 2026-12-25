import type { Network, RegistryClient } from '@zkpay/registry';
import { SdkConfigError } from './errors.js';
import { resolveNetwork, type NetworkName } from './networks.js';

/** Values by network name, such as `{ base: ... }`. CAIP-2 ids work as keys too. */
export type ByNetwork<T> = { readonly [N in NetworkName]?: T } & {
  readonly [caip2: `${string}:${string}`]: T;
};

/** Reads an option that holds one value for each network, by the CAIP-2 id of the network. */
export function parseByNetwork<T, U>(
  option: string,
  values: ByNetwork<T> | undefined,
  registry: RegistryClient,
  parseValue: (value: T, network: Network, entry: string) => U,
): ReadonlyMap<string, U> {
  const byId = new Map<string, U>();
  for (const [key, value] of Object.entries<T>(values ?? {})) {
    const network = resolveNetwork(registry, key);
    if (byId.has(network.caip2)) {
      throw new SdkConfigError(`${option} has two entries for ${network.name}. Keep one`);
    }
    byId.set(network.caip2, parseValue(value, network, `${option}.${key}`));
  }
  return byId;
}
