import type {
  SuiBalanceBreakdown,
  SuiCoinObject,
  SuiObjectInfo,
  SuiPackageInfo,
  SuiReader,
} from '@zkpay/core';
import { decodeBase64Bytes, normalizeSuiAddress } from './crypto.js';

interface GraphqlResponse<T> {
  readonly data?: T;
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
        readonly json?: unknown;
      } | null;
    } | null;
  } | null;
}

interface GraphqlPackagePayload {
  readonly object: {
    readonly address: string;
    readonly previousTransaction?: {
      readonly effects?: {
        readonly objectChanges?: {
          readonly nodes?: readonly {
            readonly address?: string;
            readonly idCreated?: boolean;
            readonly idDeleted?: boolean;
            readonly outputState?: {
              readonly asMoveObject?: {
                readonly contents?: { readonly type?: { readonly repr?: string } } | null;
              } | null;
            } | null;
          }[];
        } | null;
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

export interface SuiObjectMetadata {
  readonly ownerType?: string;
  readonly json?: unknown;
}

async function graphqlPost<T>(
  url: string,
  query: string,
  variables: Readonly<Record<string, unknown>>,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${String(res.status)} from ${url}`);
    }
    const body = (await res.json()) as GraphqlResponse<T>;
    if (body.errors !== undefined && body.errors.length > 0) {
      throw new Error(body.errors.map((e) => e.message ?? 'GraphQL error').join('; '));
    }
    if (body.data === undefined) {
      throw new Error(`Empty GraphQL response from ${url}`);
    }
    return body.data;
  } finally {
    clearTimeout(timer);
  }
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
      effects {
        objectChanges(first: 50) {
          nodes {
            address
            idCreated
            idDeleted
            outputState {
              asMoveObject {
                contents { type { repr } }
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

/**
 * Pure `fetch` Sui GraphQL reader (`D-174`, `SDK-07`). Zero `@mysten/sui` dependency.
 * Supports multi-endpoint failover and resolves live Sui GraphQL `chainIdentifier`, objects,
 * packages (with `UpgradeCap` immutability inspection), coin objects, and split balances.
 */
export function createSuiGraphqlReader(
  endpoint: string | readonly string[],
  opts?: { readonly timeoutMs?: number },
): SuiReader {
  const urls = typeof endpoint === 'string' ? [endpoint] : [...endpoint];
  if (urls.length === 0) {
    throw new RangeError('createReader requires at least one Sui GraphQL URL');
  }
  const timeoutMs = opts?.timeoutMs ?? 12_000;

  async function request<T>(
    query: string,
    variables: Readonly<Record<string, unknown>> = {},
  ): Promise<T> {
    let lastErr: unknown;
    for (const url of urls) {
      try {
        return await graphqlPost<T>(url, query, variables, timeoutMs);
      } catch (err: unknown) {
        lastErr = err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  return {
    async chainIdentifier(): Promise<string> {
      const data = await request<{ readonly chainIdentifier: string }>(CHAIN_ID_QUERY);
      return data.chainIdentifier;
    },

    async getObject(id: string): Promise<SuiObjectInfo | null> {
      const normalized = normalizeSuiAddress(id);
      const data = await request<GraphqlObjectPayload>(GET_OBJECT_QUERY, { id: normalized });
      if (data.object === null) return null;

      const type = data.object.asMoveObject?.contents?.type?.repr;
      const content: SuiObjectMetadata = {
        ...(data.object.owner?.__typename !== undefined
          ? { ownerType: data.object.owner.__typename }
          : {}),
        ...(data.object.asMoveObject?.contents?.json !== undefined
          ? { json: data.object.asMoveObject.contents.json }
          : {}),
      };
      return {
        objectId: normalizeSuiAddress(data.object.address),
        ...(type !== undefined ? { type } : {}),
        content,
      };
    },

    async getPackage(id: string): Promise<SuiPackageInfo | null> {
      const normalized = normalizeSuiAddress(id);
      const data = await request<GraphqlPackagePayload>(GET_PACKAGE_QUERY, { id: normalized });
      const pkg = data.object?.asMovePackage;
      if (pkg === null || pkg === undefined) return null;

      const modules: Record<string, Uint8Array> = {};
      for (const node of pkg.modules?.nodes ?? []) {
        modules[node.name] = decodeBase64Bytes(node.bytes);
      }

      // Inspect publish transaction object changes for any surviving 0x2::package::UpgradeCap
      let upgradeCapId: string | null = null;
      const changes = data.object?.previousTransaction?.effects?.objectChanges?.nodes;
      if (changes !== undefined) {
        for (const change of changes) {
          const repr = change.outputState?.asMoveObject?.contents?.type?.repr ?? '';
          const isUpgradeCap =
            repr.endsWith('::package::UpgradeCap') && change.idCreated === true && change.idDeleted !== true;
          if (isUpgradeCap && change.address !== undefined) {
            // Confirm whether the UpgradeCap object is still live on chain (not subsequently destroyed)
            const capLive = await this.getObject(change.address);
            if (capLive !== null) {
              upgradeCapId = capLive.objectId;
              break;
            }
          }
        }
      }

      return {
        packageId: normalizeSuiAddress(pkg.address),
        modules,
        upgradeCapId,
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
