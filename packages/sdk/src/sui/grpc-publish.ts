import { TransactionDataBuilder, type Argument, type Command } from '@mysten/sui/transactions';
import { TransportError } from '../errors.js';
import { normalizeSuiAddress } from './address.js';
import { transactionQuery } from './graphql-objects.js';
import type { GraphqlClient } from './graphql.js';
import type { SuiGrpcNode } from './grpc-node.js';
import type { TransactionCommand } from './publish.js';

function commandThatReturned(argument: Argument): number | undefined {
  if (argument.$kind === 'Result') return argument.Result;
  return argument.$kind === 'NestedResult' ? argument.NestedResult[0] : undefined;
}

function toTransactionCommand(command: Command): TransactionCommand {
  if (command.Publish !== undefined) return { kind: 'publish' };
  if (command.MoveCall === undefined) return { kind: 'other' };
  const { package: packageId, module, function: name, arguments: args } = command.MoveCall;
  return {
    kind: 'move-call',
    target: `${normalizeSuiAddress(packageId)}::${module}::${name}`,
    argumentCommands: args.map(commandThatReturned),
  };
}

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

/** The commands of the transaction that published a package. `history` can stand in for the node. */
export async function readPublishCommands(
  node: SuiGrpcNode,
  history: GraphqlClient | undefined,
  digest: string,
): Promise<readonly TransactionCommand[]> {
  try {
    const bytes = await readTransaction(node, history, digest);
    if (TransactionDataBuilder.getDigestFromBytes(bytes) !== digest) {
      throw new Error('the endpoint returned another transaction');
    }
    return TransactionDataBuilder.fromBytes(bytes).commands.map(toTransactionCommand);
  } catch (cause: unknown) {
    throw new TransportError(
      `Transaction ${digest}, which published the package, could not be read: ${(cause as Error).message}`,
      { cause },
    );
  }
}
