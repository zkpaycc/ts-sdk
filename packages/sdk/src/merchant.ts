import type { VerifiedAnchor } from '@zkpay/core';
import type { Chains } from './chains.js';
import type { WalletsByFamily } from './destinations.js';
import type { ChainReaders } from './readers.js';

/** Whose payments these are, and how to reach the chains they are on. */
export interface Merchant {
  readonly chains: Chains;
  readonly wallets: WalletsByFamily;
  /** Contracts that the registry does not list, by the CAIP-2 id of their network. */
  readonly anchorOverrides: ReadonlyMap<string, VerifiedAnchor>;
  readonly readers: ChainReaders;
}
