import { ObjectError } from '@mysten/sui/client';
import { GrpcStatusCode, RpcError, SuiGrpcClient, type SuiGrpcClientOptions } from '@mysten/sui/grpc';
import type { Argument, Command } from '@mysten/sui/transactions';
import type {
  SuiBalanceBreakdown,
  SuiCoinObject,
  SuiObjectInfo,
  SuiPackageInfo,
  SuiReader,
} from '@zkpay/core';
import { normalizeSuiAddress, type SuiObjectMetadata } from './index.js';
import { isImmutablePublish, type TransactionCommand } from './publish.js';

export interface SuiGrpcReaderOptions {
  readonly network?: SuiGrpcClientOptions['network'];
}

/** Resolves to `null` when the chain says the object does not exist. Every other failure is thrown. */
async function nullWhenMissing<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (err: unknown) {
    const missing =
      err instanceof ObjectError
        ? err.reason !== 'unknown'
        : err instanceof RpcError && err.code === GrpcStatusCode[GrpcStatusCode.NOT_FOUND];
    if (missing) return null;
    throw err;
  }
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
 * Lives behind `@zkpay/family-sui/grpc` so the root entry carries zero `@mysten/sui` dependency.
 */
export function createSuiGrpcReader(
  baseUrl: string,
  opts?: SuiGrpcReaderOptions,
): SuiReader & { readonly client: SuiGrpcClient } {
  const client = new SuiGrpcClient({
    baseUrl,
    network: opts?.network ?? 'mainnet',
  });

  async function readCommands(
    digest: string | undefined,
  ): Promise<readonly TransactionCommand[] | undefined> {
    if (digest === undefined) return undefined;
    const res = await client.getTransaction({ digest, include: { transaction: true } });
    return res.Transaction?.transaction.kind.ProgrammableTransaction?.commands.map(toTransactionCommand);
  }

  return {
    client,

    async chainIdentifier(): Promise<string> {
      const res = await client.getChainIdentifier();
      return res.chainIdentifier;
    },

    async getObject(id: string): Promise<SuiObjectInfo | null> {
      const res = await nullWhenMissing(
        client.getObject({ objectId: normalizeSuiAddress(id), include: { content: true } }),
      );
      if (res === null) return null;

      const { objectId, type, owner, content: contents } = res.object;
      const content: SuiObjectMetadata = { ownerType: owner.$kind, contents };
      return { objectId: normalizeSuiAddress(objectId), type, content };
    },

    async getPackage(id: string): Promise<SuiPackageInfo | null> {
      const normalized = normalizeSuiAddress(id);
      const call = await nullWhenMissing(
        client.ledgerService.getObject({
          objectId: normalized,
          readMask: {
            paths: ['object_id', 'previous_transaction', 'package.storage_id', 'package.modules'],
          },
        }).response,
      );
      const obj = call?.object;
      const pkg = obj?.package;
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
        immutable: isImmutablePublish(await readCommands(obj?.previousTransaction)),
      };
    },

    async listCoins(owner: string, coinType: string): Promise<readonly SuiCoinObject[]> {
      const normalizedOwner = normalizeSuiAddress(owner);
      const out: SuiCoinObject[] = [];
      let cursor: string | null | undefined = null;
      for (;;) {
        const page = await client.listCoins({
          owner: normalizedOwner,
          coinType,
          cursor,
        });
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
      const res = await client.getBalance({ owner: normalizedOwner, coinType });
      return {
        totalBalance: BigInt(res.balance.balance),
        coinObjectsBalance: BigInt(res.balance.coinBalance),
        addressBalance: BigInt(res.balance.addressBalance),
      };
    },
  };
}
