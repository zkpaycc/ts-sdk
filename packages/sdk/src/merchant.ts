import type { VerifiedAnchor } from '@zkpay/core';
import type { Chains } from './chains.js';
import type { ChainReaders } from './readers.js';

export interface Merchant {
  readonly chains: Chains;
  readonly anchorOverrides: ReadonlyMap<string, VerifiedAnchor>;
  readonly readers: ChainReaders;
}
