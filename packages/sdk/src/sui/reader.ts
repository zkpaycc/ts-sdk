import type {
  SuiBalanceBreakdown,
  SuiCoinObject,
  SuiObjectInfo,
  SuiPackageInfo,
  SuiReader,
} from '@zkpay/core';
import { createHttpClient, type HttpClient, type RpcClientOptions } from '../rpc-client.js';
import { decodeBase64Bytes, normalizeSuiAddress } from './crypto.js';
import { isImmutablePublish, type TransactionCommand } from './publish.js';

interface GraphqlResponse {
  readonly data?: unknown;
  readonly errors?: readonly { readonly message?: string }[];
}

interface GraphqlObjectPayload {
  readonly object: {
    readonly address: string;
    readonly version?: string | number;
    readonly digest?: string;
    readonly owner?: { readonly __typename?: string } | null;
    readonly asMoveObject?: {
      readonly contents?: {
        readonly type?: { readonly repr?: string };
        readonly bcs?: string | null;
        readonly json?: unknown;
      } | null;
    } | null;
  } | null;
}

interface GraphqlCommand {
  readonly __typename: string;
  readonly function?: { readonly fullyQualifiedName: string };
  readonly arguments?: readonly { readonly cmd?: number }[];
}

interface GraphqlPackagePayload {
  readonly object: {
    readonly address: string;
    readonly previousTransaction?: {
      readonly kind?: {
        readonly commands?: {
          readonly pageInfo: { readonly hasNextPage: boolean };
          readonly nodes: readonly GraphqlCommand[];
        };
      } | null;
    } | null;
    readonly asMovePackage?: {
      readonly address: string;
      readonly linkage?: readonly {
        readonly originalId: string;
        readonly upgradedId: string;
      }[];
      readonly modules?: {
        readonly nodes?: readonly {
          readonly name: string;
          readonly bytes: string;
        }[];
      } | null;
    } | null;
  } | null;
}

interface GraphqlBalancePayload {
  readonly address: {
    readonly balance?: {
      readonly totalBalance?: string | null;
      readonly coinBalance?: string | null;
      readonly addressBalance?: string | null;
    } | null;
  } | null;
}

interface GraphqlCoinsPayload {
  readonly address: {
    readonly objects?: {
      readonly nodes?: readonly {
        readonly address: string;
        readonly version?: string | number;
        readonly digest?: string;
        readonly contents?: {
          readonly json?: { readonly balance?: string | number };
        } | null;
      }[];
    } | null;
  } | null;
}

interface GraphqlTransactionPayload {
  readonly transaction?: { readonly transactionBcs?: string | null } | null;
}

export interface SuiObjectMetadata {
  readonly ownerType?: string;
  /** BCS bytes of the Move struct, starting with the 32-byte object ID. */
  readonly contents?: Uint8Array;
  readonly json?: unknown;
}

function readGraphqlData(answer: unknown, origin: string): unknown {
  const { data, errors } = answer as GraphqlResponse;
  if (errors !== undefined && errors.length > 0) {
    throw new Error(errors.map((e) => e.message ?? 'GraphQL error').join('; '));
  }
  if (data === undefined) {
    throw new Error(`Empty GraphQL response from ${origin}`);
  }
  return data;
}

const CHAIN_ID_QUERY = `query { chainIdentifier }`;

const GET_OBJECT_QUERY = `
query GetObject($id: SuiAddress!) {
  object(address: $id) {
    address
    version
    digest
    owner { __typename }
    asMoveObject {
      contents {
        type { repr }
        bcs
        json
      }
    }
  }
}
`;

const GET_PACKAGE_QUERY = `
query GetPackage($id: SuiAddress!) {
  object(address: $id) {
    address
    asMovePackage {
      address
      linkage { originalId upgradedId }
      modules(first: 50) {
        nodes { name bytes }
      }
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
}
`;

const GET_BALANCE_QUERY = `
query GetBalance($owner: SuiAddress!, $coinType: String!) {
  address(address: $owner) {
    balance(coinType: $coinType) {
      totalBalance
      coinBalance
      addressBalance
    }
  }
}
`;

const LIST_COINS_QUERY = `
query ListCoins($owner: SuiAddress!, $type: String!) {
  address(address: $owner) {
    objects(filter: { type: $type }, first: 50) {
      nodes {
        address
        version
        digest
        contents { json }
      }
    }
  }
}
`;

const GET_TRANSACTION_QUERY = `
query GetTransaction($digest: String!) {
  transaction(digest: $digest) {
    transactionBcs
  }
}
`;

/** Returns the BCS `TransactionData` bytes. The caller must check them against the digest. */
export async function readGraphqlTransactionBytes(
  http: HttpClient,
  digest: string,
): Promise<Uint8Array> {
  const query = { query: GET_TRANSACTION_QUERY, variables: { digest } };
  return await http.postJson(query, (answer, origin) => {
    const data = readGraphqlData(answer, origin) as GraphqlTransactionPayload;
    const bytes = data.transaction?.transactionBcs;
    if (typeof bytes !== 'string') {
      throw new Error(`${origin} does not have the transaction`);
    }
    return decodeBase64Bytes(bytes);
  });
}

/** `null` is the server saying that the object does not exist. An absent field says nothing. */
function requireObjectField<T>(data: { readonly object: T | null }): T | null {
  if ((data.object as T | null | undefined) === undefined) {
    throw new Error('The GraphQL response has no object field');
  }
  return data.object;
}

function toTransactionCommand(command: GraphqlCommand): TransactionCommand {
  if (command.__typename === 'PublishCommand') return { kind: 'publish' };
  if (command.function === undefined) return { kind: 'other' };
  return {
    kind: 'move-call',
    target: command.function.fullyQualifiedName,
    argumentCommands: command.arguments?.map(({ cmd }) => cmd) ?? [],
  };
}

/**
 * Pure `fetch` Sui GraphQL reader (`D-174`, `SDK-07`). Zero `@mysten/sui` dependency.
 * Supports multi-endpoint failover and resolves live Sui GraphQL `chainIdentifier`, objects,
 * packages (with proof of immutability), coin objects, and split balances.
 */
export function createSuiGraphqlReader(
  endpoint: string | readonly string[],
  opts?: Pick<RpcClientOptions, 'timeoutMs'>,
): SuiReader {
  const http = createHttpClient(endpoint, opts);

  async function request<T>(
    query: string,
    variables: Readonly<Record<string, unknown>> = {},
  ): Promise<T> {
    return (await http.postJson({ query, variables }, readGraphqlData)) as T;
  }

  return {
    async chainIdentifier(): Promise<string> {
      const data = await request<{ readonly chainIdentifier: string }>(CHAIN_ID_QUERY);
      return data.chainIdentifier;
    },

    async getObject(id: string): Promise<SuiObjectInfo | null> {
      const normalized = normalizeSuiAddress(id);
      const data = await request<GraphqlObjectPayload>(GET_OBJECT_QUERY, { id: normalized });
      const object = requireObjectField(data);
      if (object === null) return null;

      const contents = object.asMoveObject?.contents;
      const type = contents?.type?.repr;
      const content: SuiObjectMetadata = {
        ...(object.owner?.__typename !== undefined
          ? { ownerType: object.owner.__typename }
          : {}),
        ...(typeof contents?.bcs === 'string' ? { contents: decodeBase64Bytes(contents.bcs) } : {}),
        ...(contents?.json !== undefined ? { json: contents.json } : {}),
      };
      return {
        objectId: normalizeSuiAddress(object.address),
        ...(type !== undefined ? { type } : {}),
        content,
      };
    },

    async getPackage(id: string): Promise<SuiPackageInfo | null> {
      const normalized = normalizeSuiAddress(id);
      const data = await request<GraphqlPackagePayload>(GET_PACKAGE_QUERY, { id: normalized });
      const object = requireObjectField(data);
      const pkg = object?.asMovePackage;
      if (pkg === null || pkg === undefined) return null;

      const modules: Record<string, Uint8Array> = {};
      for (const node of pkg.modules?.nodes ?? []) {
        modules[node.name] = decodeBase64Bytes(node.bytes);
      }

      const commands = object?.previousTransaction?.kind?.commands;
      const immutable =
        isImmutablePublish(commands?.nodes.map(toTransactionCommand)) &&
        commands?.pageInfo.hasNextPage === false;

      return {
        packageId: normalizeSuiAddress(pkg.address),
        modules,
        immutable,
      };
    },

    async listCoins(owner: string, coinType: string): Promise<readonly SuiCoinObject[]> {
      const normalizedOwner = normalizeSuiAddress(owner);
      const type = `0x2::coin::Coin<${coinType}>`;
      const data = await request<GraphqlCoinsPayload>(LIST_COINS_QUERY, {
        owner: normalizedOwner,
        type,
      });
      const out: SuiCoinObject[] = [];
      for (const node of data.address?.objects?.nodes ?? []) {
        const rawBal = node.contents?.json?.balance;
        const balance = rawBal !== undefined ? BigInt(rawBal) : 0n;
        out.push({
          coinObjectId: normalizeSuiAddress(node.address),
          version: String(node.version ?? '0'),
          digest: node.digest ?? '',
          balance,
        });
      }
      return out;
    },

    async getBalance(owner: string, coinType: string): Promise<SuiBalanceBreakdown> {
      const normalizedOwner = normalizeSuiAddress(owner);
      const data = await request<GraphqlBalancePayload>(GET_BALANCE_QUERY, {
        owner: normalizedOwner,
        coinType,
      });
      const bal = data.address?.balance;
      const totalBalance = BigInt(bal?.totalBalance ?? '0');
      const coinObjectsBalance = BigInt(bal?.coinBalance ?? '0');
      const addressBalance = BigInt(bal?.addressBalance ?? '0');
      return { totalBalance, coinObjectsBalance, addressBalance };
    },
  };
}
