import { Transaction, TransactionDataBuilder } from '@mysten/sui/transactions';
import { fromBase58, toHex } from '@mysten/sui/utils';
import { blake2b } from '@noble/hashes/blake2.js';
import { concatBytes } from '@zkpay/core/bytes';
import { parseSuiAddress } from '../../src/sui/address.js';
import { deriveSuiRegistryId } from '../../src/sui/deposit.js';
import { SUI_1_PUBLISH_KIND_BASE64 } from '../../src/sui/schemes/sui-1.publish.gen.js';
import { buildImmutablePublishTx } from '../../src/sui/sweep.js';

export const OBJECT_DIGEST = '11111111111111111111111111111112';
const DEPLOYER = `0x${'22'.repeat(32)}`;
const GAS_COIN = { objectId: DEPLOYER, version: '1', digest: OBJECT_DIGEST };

function readCompiledPackage() {
  const [publish] = Transaction.fromKind(SUI_1_PUBLISH_KIND_BASE64).getData().commands;
  if (publish?.Publish === undefined) throw new Error('The scheme does not start with a publish');
  return publish.Publish;
}

export const COMPILED = readCompiledPackage();

export function createdId(transactionDigest: string, index: number): string {
  const preimage = [0xf1, ...fromBase58(transactionDigest), index, ...new Uint8Array(7)];
  return `0x${toHex(blake2b(Uint8Array.from(preimage), { dkLen: 32 }))}`;
}

export function encodeRegistryBcs(registryId: string, rootId: string, index: bigint | number): Uint8Array {
  const indexBytes = new Uint8Array(8);
  new DataView(indexBytes.buffer).setBigUint64(0, BigInt(index), true);
  return concatBytes([parseSuiAddress(registryId), parseSuiAddress(rootId), indexBytes]);
}

export interface PublishedContract {
  readonly transaction: Uint8Array;
  readonly digest: string;
  readonly packageId: string;
  readonly rootId: string;
  readonly registryId: string;
}

/** Without gas coins `packageIndex` is 1: Sui makes a coin of an address balance first. */
export function publishedBy(transaction: Uint8Array, packageIndex = 0): PublishedContract {
  const digest = TransactionDataBuilder.getDigestFromBytes(transaction);
  const rootId = createdId(digest, packageIndex + 1);
  return {
    transaction,
    digest,
    packageId: createdId(digest, packageIndex),
    rootId,
    registryId: deriveSuiRegistryId(rootId, 0),
  };
}

export async function publishContract(
  transaction = buildImmutablePublishTx(DEPLOYER),
  gasFrom: 'a coin' | 'an address balance' = 'a coin',
): Promise<PublishedContract> {
  transaction.setSenderIfNotSet(DEPLOYER);
  transaction.setGasPrice(1);
  transaction.setGasBudget(1);
  transaction.setExpiration({ Epoch: 1 });
  transaction.setGasPayment(gasFrom === 'a coin' ? [GAS_COIN] : []);
  return publishedBy(await transaction.build(), gasFrom === 'a coin' ? 0 : 1);
}

export const CONTRACT = await publishContract();
