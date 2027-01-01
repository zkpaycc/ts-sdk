import type { SuiCoinObject } from '@zkpay/core';
import { CONTRACT, type PublishedContract } from './publish.js';

export const TESTNET_CHAIN_ID = '69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD';

export type ReadFailure = 'unavailable' | 'HTTP 404';

export interface FakeRegistry {
  readonly type: string;
  readonly owner: 'Shared' | 'AddressOwner';
}

export type ShownContract = Omit<PublishedContract, 'registryId'>;

export interface FakeSuiCoin extends SuiCoinObject {
  readonly owner?: 'AddressOwner' | 'ConsensusAddressOwner';
}

export class FakeSuiChain {
  chainIdentifier = TESTNET_CHAIN_ID;
  packageId = '';
  registry: FakeRegistry | ReadFailure | null = null;
  packageRead: ReadFailure | null | undefined;
  publishDigest: string | undefined;
  publish: Uint8Array | 'pruned' = 'pruned';
  coins: readonly FakeSuiCoin[] = [];
  addressBalance = 0n;

  constructor() {
    this.showContract(CONTRACT);
  }

  /** From then on it says that any `Registry` belongs to this contract. */
  showContract({ packageId, digest, transaction }: ShownContract): void {
    this.packageId = packageId;
    this.registry = { type: `${packageId}::deposit::Registry`, owner: 'Shared' };
    this.publishDigest = digest;
    this.publish = transaction;
  }

  get coinBalance(): bigint {
    return this.coins.reduce((sum, { balance }) => sum + balance, 0n);
  }
}
