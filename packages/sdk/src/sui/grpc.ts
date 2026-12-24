import { ObjectError, type SuiClientTypes } from '@mysten/sui/client';
import { GrpcStatusCode, RpcError, SuiGrpcClient, type SuiGrpcClientOptions } from '@mysten/sui/grpc';
import { TransactionDataBuilder, type Argument, type Command } from '@mysten/sui/transactions';
import type {
  SuiBalanceBreakdown,
  SuiCoinObject,
  SuiObjectInfo,
  SuiPackageInfo,
  SuiReader,
} from '@zkpay/core';
import { parseRpcEndpoint } from '@zkpay/core/adapter-internal';
import { createHttpClient } from '../rpc-client.js';
import { normalizeSuiAddress, type SuiObjectMetadata } from './index.js';
import { isImmutablePublish, type TransactionCommand } from './publish.js';
import { readGraphqlTransactionBytes } from './reader.js';

export interface SuiGrpcReaderOptions {
  readonly network?: SuiGrpcClientOptions['network'];
  /**
   * Sui GraphQL URL that keeps old transactions. `getPackage` asks it for the transaction that
   * published the package when the gRPC endpoint cannot return it, for example because it pruned
   * it. The answer is checked against the digest from the gRPC endpoint, so this URL does not have
   * to be trusted.
   */
  readonly historyUrl?: string;
}

const NOT_FOUND: number = GrpcStatusCode.NOT_FOUND;
const NO_OBJECT = 'The gRPC endpoint returned no object';

/** Adds the method and code, because an `RpcError` for an HTTP error status has no message. */
async function call<T>(request: PromiseLike<T>): Promise<T> {
  try {
    return await request;
  } catch (err: unknown) {
    if (!(err instanceof RpcError)) throw err;
    const method = `${err.serviceName ?? 'gRPC'}/${err.methodName ?? 'call'}`;
    const detail = err.message === '' ? '' : `: ${err.message}`;
    throw new Error(`${method} failed with ${err.code}${detail}`, { cause: err });
  }
}

/** Resolves to `null` when the server says that this object does not exist. */
async function nullWhenMissing<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (err: unknown) {
    if (err instanceof ObjectError && err.reason !== 'unknown') return null;
    throw err;
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function commandThatReturned(argument: Argument): number | undefined {
  if (argument.$kind === 'Result') return argument.Result;
  if (argument.$kind === 'NestedResult') return argument.NestedResult[0];
  return undefined;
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

/**
 * Optional `@mysten/sui` gRPC-backed `SuiReader` (`SDK-07`, `D-91`).
 * Lives behind `@zkpay/sdk/sui/grpc` so the root entry carries zero `@mysten/sui` dependency.
 */
export function createSuiGrpcReader(
  baseUrl: string,
  opts?: SuiGrpcReaderOptions,
): SuiReader & { readonly client: SuiGrpcClient } {
  const history = opts?.historyUrl === undefined ? undefined : createHttpClient(opts.historyUrl);
  const client = new SuiGrpcClient({
    baseUrl: parseRpcEndpoint(baseUrl).url,
    network: opts?.network ?? 'mainnet',
  });

  async function readFullnodeTransactionBytes(digest: string): Promise<Uint8Array> {
    const { response } = await call(
      client.ledgerService.batchGetTransactions({
        digests: [digest],
        readMask: { paths: ['transaction.bcs'] },
      }),
    );
    const result = response.transactions[0]?.result;
    if (result?.oneofKind === 'error') throw new Error(result.error.message);
    const bytes =
      result?.oneofKind === 'transaction' ? result.transaction.transaction?.bcs?.value : undefined;
    if (bytes === undefined) throw new Error('The gRPC endpoint returned no transaction bytes');
    return bytes;
  }

  async function readPublishTransactionBytes(digest: string): Promise<Uint8Array> {
    try {
      return await readFullnodeTransactionBytes(digest);
    } catch (fullnodeError: unknown) {
      if (history === undefined) throw fullnodeError;
      try {
        return await readGraphqlTransactionBytes(history, digest);
      } catch (historyError: unknown) {
        throw new AggregateError(
          [fullnodeError, historyError],
          `${errorMessage(fullnodeError)}; ${errorMessage(historyError)}`,
          { cause: historyError },
        );
      }
    }
  }

  async function readPublishCommands(
    digest: string | undefined,
  ): Promise<readonly TransactionCommand[] | undefined> {
    if (digest === undefined) return undefined;
    try {
      const bytes = await readPublishTransactionBytes(digest);
      if (TransactionDataBuilder.getDigestFromBytes(bytes) !== digest) {
        throw new Error('the endpoint returned another transaction');
      }
      return TransactionDataBuilder.fromBytes(bytes).commands.map(toTransactionCommand);
    } catch (cause: unknown) {
      throw new Error(
        `Transaction ${digest}, which published the package, could not be read: ${errorMessage(cause)}`,
        { cause },
      );
    }
  }

  return {
    client,

    async chainIdentifier(): Promise<string> {
      const res = await call(client.getChainIdentifier());
      return res.chainIdentifier;
    },

    async getObject(id: string): Promise<SuiObjectInfo | null> {
      const res = await nullWhenMissing(
        call(client.getObject({ objectId: normalizeSuiAddress(id), include: { content: true } })),
      );
      if (res === null) return null;

      const object = res.object as typeof res.object | undefined;
      if (object === undefined) throw new Error(NO_OBJECT);
      const { objectId, type, owner, content: contents } = object;
      const content: SuiObjectMetadata = { ownerType: owner.$kind, contents };
      return { objectId: normalizeSuiAddress(objectId), type, content };
    },

    async getPackage(id: string): Promise<SuiPackageInfo | null> {
      const normalized = normalizeSuiAddress(id);
      const { response } = await call(
        client.ledgerService.batchGetObjects({
          requests: [{ objectId: normalized }],
          readMask: {
            paths: ['object_id', 'previous_transaction', 'package.storage_id', 'package.modules'],
          },
        }),
      );
      const result = response.objects[0]?.result;
      if (result?.oneofKind === 'error') {
        if (result.error.code === NOT_FOUND) return null;
        throw new Error(result.error.message);
      }
      if (result?.oneofKind !== 'object') throw new Error(NO_OBJECT);
      const { package: pkg, previousTransaction } = result.object;
      if (pkg === undefined) return null;

      const modules: Record<string, Uint8Array> = {};
      for (const mod of pkg.modules) {
        if (mod.name !== undefined && mod.contents !== undefined) {
          modules[mod.name] = mod.contents;
        }
      }

      return {
        packageId: normalizeSuiAddress(pkg.storageId ?? normalized),
        modules,
        immutable: isImmutablePublish(await readPublishCommands(previousTransaction)),
      };
    },

    async listCoins(owner: string, coinType: string): Promise<readonly SuiCoinObject[]> {
      const normalizedOwner = normalizeSuiAddress(owner);
      const out: SuiCoinObject[] = [];
      let cursor: string | null = null;
      for (;;) {
        const page: SuiClientTypes.ListCoinsResponse = await call(
          client.listCoins({ owner: normalizedOwner, coinType, cursor }),
        );
        for (const coin of page.objects) {
          out.push({
            coinObjectId: normalizeSuiAddress(coin.objectId),
            version: coin.version,
            digest: coin.digest,
            balance: BigInt(coin.balance),
          });
        }
        if (!page.hasNextPage || page.cursor === null) {
          break;
        }
        cursor = page.cursor;
      }
      return out;
    },

    async getBalance(owner: string, coinType: string): Promise<SuiBalanceBreakdown> {
      const normalizedOwner = normalizeSuiAddress(owner);
      const res = await call(client.getBalance({ owner: normalizedOwner, coinType }));
      return {
        totalBalance: BigInt(res.balance.balance),
        coinObjectsBalance: BigInt(res.balance.coinBalance),
        addressBalance: BigInt(res.balance.addressBalance),
      };
    },
  };
}
