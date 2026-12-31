import { Transaction, TransactionDataBuilder } from '@mysten/sui/transactions';
import { fromBase58, toHex } from '@mysten/sui/utils';
import { blake2b } from '@noble/hashes/blake2.js';
import { SUI_1_SCHEME } from '../../src/sui/schemes/sui-1.gen.js';
import { buildImmutablePublishTx } from '../../src/sui/sweep.js';

export const OBJECT_DIGEST = '11111111111111111111111111111112';
const DEPLOYER = `0x${'22'.repeat(32)}`;
const GAS_COIN = { objectId: DEPLOYER, version: '1', digest: OBJECT_DIGEST };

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

export interface PublishOptions {
  readonly sender?: string;
  readonly gasFrom?: 'a coin' | 'an address balance';
}

export async function publishContract(
  transaction = buildImmutablePublishTx(DEPLOYER),
  { sender = DEPLOYER, gasFrom = 'a coin' }: PublishOptions = {},
): Promise<PublishedContract> {
  transaction.setSender(sender);
  transaction.setGasPrice(1);
  transaction.setGasBudget(1);
  transaction.setExpiration({ Epoch: 1 });
  transaction.setGasPayment(gasFrom === 'a coin' ? [GAS_COIN] : []);
  const bytes = await transaction.build();
  const digest = TransactionDataBuilder.getDigestFromBytes(bytes);
  /** Sui makes a coin of an address balance, before it publishes. */
  const packageNumber = gasFrom === 'a coin' ? 0 : 1;
  return {
    transaction: bytes,
    digest,
    packageId: createdId(digest, packageNumber),
    registryId: createdId(digest, packageNumber + 1),
  };
}

export const CONTRACT = await publishContract();
