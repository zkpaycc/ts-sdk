import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { TransactionDataBuilder, type Argument, type Command } from '@mysten/sui/transactions';
import { normalizeSuiAddress, toBase64 } from '@mysten/sui/utils';
import type { SuiCoinObject } from '@zkpay/core';
import { concatBytes } from '@zkpay/core/bytes';
import { buildSchema, graphql } from 'graphql';
import { PACKAGE_ID } from './payment.js';
import type { FakeSuiChain, ReadFailure } from './fake-chain.js';

const { resolve } = createRequire(import.meta.url);
const SUI_PACKAGE = path.join(path.dirname(resolve('@mysten/sui/grpc')), '../..');
const SCHEMA = buildSchema(
  readFileSync(path.join(SUI_PACKAGE, 'src/graphql/generated/schema.graphql'), 'utf8'),
);

export interface GraphqlRequest {
  readonly query: string;
  readonly variables?: Readonly<Record<string, unknown>>;
}

interface PageArguments {
  readonly first: number;
  readonly after?: string | null;
}

export class HttpFailure extends Error {
  readonly status = 404;
}

export function failRead(failure: ReadFailure): never {
  if (failure === 'HTTP 404') throw new HttpFailure();
  throw new Error('unavailable');
}

function toPage<Node>(nodes: readonly Node[], { first, after }: PageArguments) {
  const start = Number(after ?? 0);
  const end = start + first;
  const hasNextPage = nodes.length > end;
  return {
    nodes: nodes.slice(start, end),
    pageInfo: { hasNextPage, endCursor: hasNextPage ? String(end) : null },
  };
}

function toArgument(argument: Argument) {
  if (argument.$kind === 'Result') return { __typename: 'TxResult', cmd: argument.Result };
  if (argument.$kind === 'NestedResult') {
    const [cmd, ix] = argument.NestedResult;
    return { __typename: 'TxResult', cmd, ix };
  }
  return { __typename: 'Input', ix: 0 };
}

function toCommand({ $kind, MoveCall }: Command) {
  if (MoveCall === undefined) return { __typename: `${$kind}Command` };
  const { package: packageId, module, function: name, arguments: args } = MoveCall;
  return {
    __typename: 'MoveCallCommand',
    function: { fullyQualifiedName: `${normalizeSuiAddress(packageId)}::${module}::${name}` },
    arguments: args.map(toArgument),
  };
}

function toTransactionKind({ publish }: FakeSuiChain) {
  if (publish === 'pruned') return null;
  if (publish === 'genesis') return { __typename: 'GenesisTransaction' };
  const commands = TransactionDataBuilder.fromBytes(publish).commands.map(toCommand);
  return {
    __typename: 'ProgrammableTransaction',
    commands: (page: PageArguments) => toPage(commands, page),
  };
}

function toPackage(chain: FakeSuiChain) {
  if (chain.packageRead === null) return null;
  if (chain.packageRead !== undefined) failRead(chain.packageRead);
  const modules = Object.entries(chain.modules).map(([name, bytes]) => ({
    name,
    bytes: toBase64(bytes),
  }));
  return {
    address: PACKAGE_ID,
    asMovePackage: {
      modules: (page: PageArguments) => toPage(modules, page),
      linkage: chain.linkage.map((id) => ({ originalId: id, upgradedId: id })),
    },
    previousTransaction:
      chain.publishDigest === undefined ? null : { kind: toTransactionKind(chain) },
  };
}

function toRegistry({ registry }: FakeSuiChain, address: string) {
  if (registry === null) return null;
  if (typeof registry === 'string') failRead(registry);
  const { type, owner, contents } = registry;
  return {
    address,
    owner: { __typename: owner },
    asMoveObject: {
      contents: { type: { repr: type }, bcs: contents && toBase64(contents) },
    },
  };
}

const COIN_FILTER = /^0x2::coin::Coin<.+>$/;

function toCoinObject({ coinObjectId, version, digest, balance }: SuiCoinObject) {
  const amount = new Uint8Array(8);
  new DataView(amount.buffer).setBigUint64(0, balance, true);
  const bcs = toBase64(concatBytes([Buffer.from(coinObjectId.slice(2), 'hex'), amount]));
  return { address: coinObjectId, version: Number(version), digest, contents: { bcs } };
}

function toAccount(chain: FakeSuiChain, address: string) {
  const { coins, coinBalance, addressBalance } = chain;
  return {
    address,
    balance: () => ({
      totalBalance: String(coinBalance + addressBalance),
      coinBalance: String(coinBalance),
      addressBalance: String(addressBalance),
    }),
    objects: ({ filter, ...page }: PageArguments & { readonly filter: { readonly type: string } }) =>
      toPage(COIN_FILTER.test(filter.type) ? coins.map(toCoinObject) : [], page),
  };
}

/** Executes the query on the official schema, so a wrong field or argument fails as on a real node. */
export async function answerGraphql(
  chain: FakeSuiChain,
  { query, variables = {} }: GraphqlRequest,
): Promise<unknown> {
  const failures: HttpFailure[] = [];
  const guard =
    <Args, Result>(read: (args: Args) => Result) =>
    (args: Args): Result => {
      try {
        return read(args);
      } catch (error: unknown) {
        if (error instanceof HttpFailure) failures.push(error);
        throw error;
      }
    };
  const answer = await graphql({
    schema: SCHEMA,
    source: query,
    variableValues: variables,
    rootValue: {
      chainIdentifier: chain.chainIdentifier,
      object: guard(({ address }: { readonly address: string }) =>
        address === PACKAGE_ID ? toPackage(chain) : toRegistry(chain, address),
      ),
      address: ({ address }: { readonly address: string }) => toAccount(chain, address),
    },
  });
  if (failures[0] !== undefined) throw failures[0];
  return answer;
}

/** A GraphQL endpoint that keeps every transaction. */
export async function answerHistory(
  transactions: ReadonlyMap<string, Uint8Array>,
  { query, variables = {} }: GraphqlRequest,
): Promise<unknown> {
  return graphql({
    schema: SCHEMA,
    source: query,
    variableValues: variables,
    rootValue: {
      transaction: ({ digest }: { readonly digest: string }) => {
        const bytes = transactions.get(digest);
        return bytes === undefined ? null : { transactionBcs: toBase64(bytes) };
      },
    },
  });
}

