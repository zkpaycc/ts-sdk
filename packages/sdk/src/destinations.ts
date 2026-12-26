import type { AdapterSet } from '@zkpay/core';
import type { Network } from '@zkpay/registry';
import { SdkConfigError } from './errors.js';

/** A wallet address, or several. New payments pay the first one, and every one counts as yours. */
export type Destination = string | readonly string[];

/** The wallets that receive your money. Set one for each kind of chain you accept. */
export interface Destinations {
  /** Used on Ethereum, Base, BNB Smart Chain and their testnets. */
  readonly evm?: Destination;
  readonly solana?: Destination;
  readonly sui?: Destination;
}

type Wallets = readonly [Uint8Array, ...Uint8Array[]];

/** The raw addresses of the merchant's wallets, by chain family. */
export type WalletsByFamily = ReadonlyMap<string, Wallets>;

const FAMILY_BY_DESTINATION: Readonly<Record<string, string>> = Object.freeze({
  evm: 'eip155',
  solana: 'solana',
  sui: 'sui',
});

/** The key that a merchant sets in `destinations` for a chain family. */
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

function parseWallets(
  key: string,
  addresses: Destination | undefined,
  parseAddress: (address: string) => Uint8Array,
): Wallets {
  const [first, ...others] = typeof addresses === 'string' ? [addresses] : (addresses ?? []);
  if (!first || others.includes('')) throw new SdkConfigError(`destinations.${key} is empty`);
  return [parseAddress(first), ...others.map(parseAddress)];
}

/** Parses every address once, so that a bad one fails at startup and not at the first payment. */
export function parseDestinations(
  destinations: Destinations,
  adapters: AdapterSet,
  extraFamilies: ReadonlySet<string>,
): WalletsByFamily {
  const byFamily = new Map<string, Wallets>();
  const keyByFamily = new Map<string, string>();
  for (const [key, addresses] of Object.entries<Destination | undefined>({ ...destinations })) {
    const family = resolveFamily(key, extraFamilies);
    const adapter = adapters.getByFamily(family);
    if (adapter === undefined) throw new SdkConfigError(`No adapter for destination "${key}"`);
    const otherKey = keyByFamily.get(family);
    if (otherKey !== undefined) {
      throw new SdkConfigError(
        `destinations.${otherKey} and destinations.${key} are for the same chains. Keep one`,
      );
    }
    keyByFamily.set(family, key);
    byFamily.set(family, parseWallets(key, addresses, (address) => adapter.parseAddress(address)));
  }
  return byFamily;
}

/** The wallet that new payments on this network pay. */
export function walletOn(wallets: WalletsByFamily, { family, name }: Network): Uint8Array {
  const [first] = wallets.get(family) ?? [];
  if (first === undefined) {
    throw new SdkConfigError(
      `No destination for ${name}. Set destinations.${destinationKey(family)} in createZkpay`,
    );
  }
  return first;
}
