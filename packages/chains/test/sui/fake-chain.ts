import type { SuiCoinObject } from '../../src/types.js';
import { CONTRACT, encodeRegistryBcs, type PublishedContract } from './publish.js';
import { deriveSuiRegistryId } from '../../src/sui/deposit.js';

export const TESTNET_CHAIN_ID = '69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD';

export type ReadFailure = 'unavailable' | 'HTTP 404';

export interface FakeRegistry {
  readonly type: string;
  readonly owner: 'Shared' | 'AddressOwner';
  readonly bcs?: Uint8Array;
}

export type ShownContract = Omit<PublishedContract, 'registryId'>;

export interface FakeSuiCoin extends SuiCoinObject {
  readonly owner?: 'AddressOwner' | 'ConsensusAddressOwner';
}

export class FakeSuiChain {
  chainIdentifier = TESTNET_CHAIN_ID;
  packageId = '';
  rootId = '';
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
  showContract({ packageId, rootId, digest, transaction }: ShownContract): void {
    this.packageId = packageId;
    this.rootId = rootId;
    this.registry = {
      type: `${packageId}::deposit::Registry`,
      owner: 'Shared',
      bcs: encodeRegistryBcs(deriveSuiRegistryId(rootId, 0), rootId, 0),
    };
    this.publishDigest = digest;
    this.publish = transaction;
  }

  get coinBalance(): bigint {
    return this.coins.reduce((sum, { balance }) => sum + balance, 0n);
  }
}
