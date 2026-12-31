import { TransactionDataBuilder } from '@mysten/sui/transactions';
import { TransportError } from '../errors.js';
import { transactionQuery } from './graphql-objects.js';
import type { GraphqlClient } from './graphql.js';
import type { SuiGrpcNode } from './grpc-node.js';
import { readFields } from './grpc-objects.js';

async function readFromNode({ origin, call }: SuiGrpcNode, digest: string): Promise<Uint8Array> {
  const { response } = await call(({ ledgerService }) =>
    ledgerService.batchGetTransactions({
      digests: [digest],
      readMask: { paths: ['transaction.bcs'] },
    }),
  );
  const result = response.transactions[0]?.result;
  const transaction = result?.oneofKind === 'transaction' ? result.transaction : undefined;
  const bytes = transaction?.transaction?.bcs?.value;
  if (bytes !== undefined) return bytes;
  const reason = result?.oneofKind === 'error' ? result.error.message : 'no transaction bytes';
  throw new TransportError(`Incomplete answer from ${origin}: ${reason}`);
}

async function readTransaction(
  node: SuiGrpcNode,
  history: GraphqlClient | undefined,
  digest: string,
): Promise<Uint8Array> {
  try {
    return await readFromNode(node, digest);
  } catch (nodeError: unknown) {
    if (history === undefined) throw nodeError;
    try {
      return await history.ask(transactionQuery(digest));
    } catch (historyError: unknown) {
      const errors = [nodeError, historyError] as readonly Error[];
      const message = errors.map((error) => error.message).join('; ');
      throw new AggregateError(errors, message, { cause: historyError });
    }
  }
}

export async function readPublishTransaction(
  node: SuiGrpcNode,
  history: GraphqlClient | undefined,
  packageId: string,
): Promise<Uint8Array | null> {
  const object = await readFields(node, packageId, ['previous_transaction']);
  if (object === null) return null;
  const { previousTransaction: digest } = object;
  if (digest === undefined) {
    throw new TransportError(`Incomplete answer from ${node.origin}: no publish transaction`);
  }
  try {
    const bytes = await readTransaction(node, history, digest);
    if (TransactionDataBuilder.getDigestFromBytes(bytes) !== digest) {
      throw new Error('the endpoint returned another transaction');
    }
    return bytes;
  } catch (cause: unknown) {
    throw new TransportError(
      `Transaction ${digest}, which published the package, could not be read: ${(cause as Error).message}`,
      { cause },
    );
  }
}
