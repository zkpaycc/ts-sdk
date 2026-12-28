import { TransactionDataBuilder, type Transaction } from '@mysten/sui/transactions';
import { fromBase64 } from '@mysten/sui/utils';
import type { SuiCoinObject } from '@zkpay/core';
import { concatBytes } from '@zkpay/core/bytes';
import {
  parseSuiAddress,
  patchMoveModuleSelfAddress,
  schemeConstants,
} from '../../src/sui/index.js';
import { SUI_1_SCHEME } from '../../src/sui/schemes/sui-1.gen.js';
import { buildImmutablePublishTx } from '../../src/sui/sweep.js';
import { PACKAGE_ID, REGISTRY_ID } from './payment.js';

/** The whole genesis digest. Its first 4 bytes are the network ref of the testnet. */
export const TESTNET_CHAIN_ID = '69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD';
export const OBJECT_DIGEST = '11111111111111111111111111111112';
const DEPLOYER = `0x${'22'.repeat(32)}`;

export type ReadFailure = 'unavailable' | 'HTTP 404';

export interface FakeRegistry {
  readonly type: string;
  readonly owner: 'Shared' | 'AddressOwner';
  readonly contents: Uint8Array | null;
}

/** What the chain knows about a transaction. `pruned` ones are gone from the full node. */
export type FakeTransaction = Uint8Array | 'pruned' | 'genesis';

export function encodeRegistry(
  registryId = REGISTRY_ID,
  treasury: string = schemeConstants().treasury,
): Uint8Array {
  return concatBytes([parseSuiAddress(registryId), parseSuiAddress(treasury)]);
}

export async function buildBytes(transaction: Transaction): Promise<Uint8Array> {
  transaction.setSender(DEPLOYER);
  transaction.setGasPrice(1);
  transaction.setGasBudget(1);
  transaction.setGasPayment([{ objectId: DEPLOYER, version: '1', digest: OBJECT_DIGEST }]);
  return transaction.build();
}

export const digestOf = (bytes: Uint8Array): string =>
  TransactionDataBuilder.getDigestFromBytes(bytes);

/** A chain with the zkpay package on it. Tests change what it holds and what its nodes refuse. */
export class FakeSuiChain {
  chainIdentifier = TESTNET_CHAIN_ID;
  registry: FakeRegistry | ReadFailure | null = {
    type: `${PACKAGE_ID}::deposit::Registry`,
    owner: 'Shared',
    contents: encodeRegistry(),
  };
  packageRead: ReadFailure | null | undefined;
  modules: Readonly<Record<string, Uint8Array>> = {
    deposit: patchMoveModuleSelfAddress(
      fromBase64(SUI_1_SCHEME.modulesBase64[0] ?? ''),
      parseSuiAddress(PACKAGE_ID),
    ),
  };
  linkage: readonly string[] = ['0x1', '0x2'];
  /** The digest that the package names, and what the full node answers for it. */
  publishDigest: string | undefined;
  publish: FakeTransaction = 'genesis';
  coins: readonly SuiCoinObject[] = [];
  addressBalance = 0n;

  static async create(): Promise<FakeSuiChain> {
    const chain = new FakeSuiChain();
    await chain.publishWith(buildImmutablePublishTx(DEPLOYER));
    return chain;
  }

  async publishWith(transaction: Transaction): Promise<void> {
    const bytes = await buildBytes(transaction);
    this.publish = bytes;
    this.publishDigest = digestOf(bytes);
  }

  get coinBalance(): bigint {
    return this.coins.reduce((sum, { balance }) => sum + balance, 0n);
  }
}
