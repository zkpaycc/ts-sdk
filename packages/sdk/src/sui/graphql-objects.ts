import { base64 } from '@scure/base';
import type { SuiObjectInfo, SuiPackageInfo } from '@zkpay/core';
import { normalizeSuiAddress } from './address.js';
import type { SuiObjectMetadata } from './anchor.js';
import type { GraphqlQuery, Nullable } from './graphql.js';
import { isImmutablePublish, type TransactionCommand } from './publish.js';

interface ObjectNode {
  readonly address: string;
  readonly owner?: Nullable<{ readonly __typename: string }>;
  readonly asMoveObject?: Nullable<{
    readonly contents?: Nullable<{
      readonly type?: Nullable<{ readonly repr: string }>;
      readonly bcs?: Nullable<string>;
    }>;
  }>;
}

interface CommandNode {
  readonly __typename: string;
  readonly function?: { readonly fullyQualifiedName: string };
  readonly arguments?: readonly { readonly cmd?: number }[];
}

interface PackageNode {
  readonly asMovePackage?: Nullable<{
    readonly modules?: Nullable<{
      readonly nodes: readonly { readonly name: string; readonly bytes: string }[];
    }>;
    readonly linkage?: Nullable<
      readonly { readonly originalId: string; readonly upgradedId: string }[]
    >;
  }>;
  readonly previousTransaction?: Nullable<{
    readonly kind?: Nullable<{
      readonly commands?: {
        readonly pageInfo: { readonly hasNextPage: boolean };
        readonly nodes: readonly CommandNode[];
      };
    }>;
  }>;
}

interface TransactionData {
  readonly transaction?: Nullable<{ readonly transactionBcs?: Nullable<string> }>;
}

const OBJECT_QUERY = `
query ($id: SuiAddress!) {
  object(address: $id) {
    address
    owner { __typename }
    asMoveObject { contents { type { repr } bcs } }
  }
}`;

const PACKAGE_QUERY = `
query ($id: SuiAddress!) {
  object(address: $id) {
    asMovePackage {
      modules(first: 50) { nodes { name bytes } }
      linkage { originalId upgradedId }
    }
    previousTransaction {
      kind {
        ... on ProgrammableTransaction {
          commands(first: 2) {
            pageInfo { hasNextPage }
            nodes {
              __typename
              ... on MoveCallCommand {
                function { fullyQualifiedName }
                arguments { ... on TxResult { cmd } }
              }
            }
          }
        }
      }
    }
  }
}`;

const TRANSACTION_QUERY = `
query ($digest: String!) {
  transaction(digest: $digest) { transactionBcs }
}`;

function toObjectInfo({ address, owner, asMoveObject }: ObjectNode): SuiObjectInfo | undefined {
  if (!owner) return undefined;
  const { type, bcs } = asMoveObject?.contents ?? {};
  const content: SuiObjectMetadata = {
    ownerType: owner.__typename,
    contents: typeof bcs === 'string' ? base64.decode(bcs) : undefined,
  };
  return {
    objectId: normalizeSuiAddress(address),
    ...(type ? { type: type.repr } : {}),
    content,
  };
}

function toTransactionCommand(node: CommandNode): TransactionCommand {
  if (node.__typename === 'PublishCommand') return { kind: 'publish' };
  if (node.function === undefined) return { kind: 'other' };
  return {
    kind: 'move-call',
    target: node.function.fullyQualifiedName,
    argumentCommands: node.arguments?.map(({ cmd }) => cmd) ?? [],
  };
}

function toPackageInfo(
  packageId: string,
  { asMovePackage, previousTransaction }: PackageNode,
): SuiPackageInfo | null {
  if (!asMovePackage) return null;
  const modules = asMovePackage.modules?.nodes ?? [];
  const linkage = asMovePackage.linkage?.flatMap(({ originalId, upgradedId }) => [
    normalizeSuiAddress(originalId),
    normalizeSuiAddress(upgradedId),
  ]);
  const commands = previousTransaction?.kind?.commands;
  return {
    packageId,
    modules: Object.fromEntries(modules.map(({ name, bytes }) => [name, base64.decode(bytes)])),
    immutable:
      isImmutablePublish(commands?.nodes.map(toTransactionCommand)) &&
      commands?.pageInfo.hasNextPage === false,
    ...(linkage === undefined ? {} : { linkage }),
  };
}

/** `null` is the server saying that the object does not exist. An absent field says nothing. */
export function objectQuery(
  id: string,
): GraphqlQuery<{ readonly object?: ObjectNode | null }, SuiObjectInfo | null> {
  return {
    query: OBJECT_QUERY,
    variables: { id },
    read: ({ object }) => object && toObjectInfo(object),
  };
}

export function packageQuery(
  id: string,
): GraphqlQuery<{ readonly object?: PackageNode | null }, SuiPackageInfo | null> {
  return {
    query: PACKAGE_QUERY,
    variables: { id },
    read: ({ object }) => object && toPackageInfo(id, object),
  };
}

/** The BCS bytes of a transaction. The caller has to check them against the digest. */
export function transactionQuery(digest: string): GraphqlQuery<TransactionData, Uint8Array> {
  return {
    query: TRANSACTION_QUERY,
    variables: { digest },
    read: ({ transaction }) =>
      transaction?.transactionBcs ? base64.decode(transaction.transactionBcs) : undefined,
  };
}
