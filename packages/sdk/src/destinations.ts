import type { AdapterSet } from '@zkpay/core';
import { SdkConfigError } from './errors.js';

const FAMILY_BY_DESTINATION: Readonly<Record<string, string>> = Object.freeze({
  evm: 'eip155',
  solana: 'solana',
  sui: 'sui',
});

/** The wallets that receive your money. Set one for each kind of chain you accept. */
export interface Destinations {
  /** Used on Ethereum, Base, BNB Smart Chain and their testnets. */
  readonly evm?: string;
  readonly solana?: string;
  readonly sui?: string;
}

/** The key a merchant sets in `destinations` for a chain family. */
export function destinationKey(family: string): string {
  const entry = Object.entries(FAMILY_BY_DESTINATION).find(([, name]) => name === family);
  return entry?.[0] ?? family;
}

function resolveFamily(key: string, extraFamilies: ReadonlySet<string>): string {
  const family = Object.hasOwn(FAMILY_BY_DESTINATION, key) ? FAMILY_BY_DESTINATION[key] : undefined;
  if (family !== undefined) return family;
  if (extraFamilies.has(key)) return key;
  throw new SdkConfigError(
    `Unknown destination "${key}". Use one of: ${Object.keys(FAMILY_BY_DESTINATION).join(', ')}`,
  );
}

/** Parses every destination once, so a bad address fails at startup and not at the first payment. */
export function parseDestinations(
  destinations: Destinations,
  adapters: AdapterSet,
  extraFamilies: ReadonlySet<string>,
): ReadonlyMap<string, Uint8Array> {
  const byFamily = new Map<string, Uint8Array>();
  const keyByFamily = new Map<string, string>();
  for (const [key, address] of Object.entries<string | undefined>({ ...destinations })) {
    const family = resolveFamily(key, extraFamilies);
    if (address === undefined || address.length === 0) {
      throw new SdkConfigError(`destinations.${key} is empty`);
    }
    const adapter = adapters.getByFamily(family);
    if (adapter === undefined) {
      throw new SdkConfigError(`No adapter for destination "${key}"`);
    }
    const otherKey = keyByFamily.get(family);
    if (otherKey !== undefined) {
      throw new SdkConfigError(
        `destinations.${otherKey} and destinations.${key} are for the same chains. Keep one`,
      );
    }
    keyByFamily.set(family, key);
    byFamily.set(family, adapter.parseAddress(address));
  }
  return byFamily;
}
