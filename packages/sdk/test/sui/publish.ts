import { Transaction, TransactionDataBuilder } from '@mysten/sui/transactions';
import { fromBase58, toHex } from '@mysten/sui/utils';
import { blake2b } from '@noble/hashes/blake2.js';
import { SUI_1_SCHEME } from '../../src/sui/schemes/sui-1.gen.js';
import { buildImmutablePublishTx } from '../../src/sui/sweep.js';

export const OBJECT_DIGEST = '11111111111111111111111111111112';
const DEPLOYER = `0x${'22'.repeat(32)}`;

async function buildBytes(transaction: Transaction, sender: string): Promise<Uint8Array> {
  transaction.setSender(sender);
  transaction.setGasPrice(1);
  transaction.setGasBudget(1);
  transaction.setGasPayment([{ objectId: DEPLOYER, version: '1', digest: OBJECT_DIGEST }]);
  return transaction.build();
}

export interface CompiledPackage {
  readonly modules: readonly string[];
  readonly dependencies: readonly string[];
}

function readCompiledPackage(): CompiledPackage {
  const [publish] = Transaction.fromKind(SUI_1_SCHEME.publishKindBase64).getData().commands;
  if (publish?.Publish === undefined) throw new Error('The scheme does not start with a publish');
  return publish.Publish;
}

export const COMPILED = readCompiledPackage();

/** Number 1 is the first after a coin that Sui makes when an address balance pays the gas. */
export function createdId(transactionDigest: string, number: number): string {
  const preimage = [0xf1, ...fromBase58(transactionDigest), number, ...new Uint8Array(7)];
  return `0x${toHex(blake2b(Uint8Array.from(preimage), { dkLen: 32 }))}`;
}

export interface PublishedContract {
  readonly transaction: Uint8Array;
  readonly digest: string;
  readonly packageId: string;
  readonly registryId: string;
}

export async function publishContract(
  transaction = buildImmutablePublishTx(DEPLOYER),
  sender = DEPLOYER,
): Promise<PublishedContract> {
  const bytes = await buildBytes(transaction, sender);
  const digest = TransactionDataBuilder.getDigestFromBytes(bytes);
  return {
    transaction: bytes,
    digest,
    packageId: createdId(digest, 0),
    registryId: createdId(digest, 1),
  };
}

export const CONTRACT = await publishContract();
