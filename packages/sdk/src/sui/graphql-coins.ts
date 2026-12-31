import { base64 } from '@scure/base';
import type { SuiBalanceBreakdown, SuiCoinObject } from '@zkpay/core';
import { readUint64 } from '../little-endian.js';
import { SUI_ADDRESS_LENGTH, normalizeSuiAddress } from './address.js';
import type { GraphqlQuery, Nullable } from './graphql.js';

interface BalanceData {
  readonly address?: Nullable<{
    readonly balance?: Nullable<{
      readonly totalBalance?: Nullable<string>;
      readonly coinBalance?: Nullable<string>;
      readonly addressBalance?: Nullable<string>;
    }>;
  }>;
}

interface CoinNode {
  readonly address: string;
  readonly version?: Nullable<number>;
  readonly digest?: Nullable<string>;
  readonly owner?: Nullable<{ readonly __typename?: Nullable<string> }>;
  readonly contents?: Nullable<{ readonly bcs?: Nullable<string> }>;
}

interface CoinsData {
  readonly address?: Nullable<{
    readonly objects?: Nullable<{
      readonly pageInfo: {
        readonly hasNextPage: boolean;
        readonly endCursor?: Nullable<string>;
      };
      readonly nodes: readonly CoinNode[];
    }>;
  }>;
}

export interface CoinPage {
  readonly coins: readonly SuiCoinObject[];
  readonly nextCursor: string | null;
}

const BALANCE_QUERY = `
query ($owner: SuiAddress!, $coinType: String!) {
  address(address: $owner) {
    balance(coinType: $coinType) { totalBalance coinBalance addressBalance }
  }
}`;

/** 50 is the most that the public endpoints give at once. */
const COINS_QUERY = `
query ($owner: SuiAddress!, $type: String!, $cursor: String) {
  address(address: $owner) {
    objects(filter: { type: $type }, first: 50, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      nodes { address version digest owner { __typename } contents { bcs } }
    }
  }
}`;

function toBalance({ address }: BalanceData): SuiBalanceBreakdown | undefined {
  const { totalBalance, coinBalance, addressBalance } = address?.balance ?? {};
  if (!totalBalance || !coinBalance || !addressBalance) return undefined;
  return {
    totalBalance: BigInt(totalBalance),
    coinObjectsBalance: BigInt(coinBalance),
    addressBalance: BigInt(addressBalance),
  };
}

/** The BCS bytes of a `Coin<T>` are its object id and its balance. */
function toCoin({
  address,
  version,
  digest,
  owner,
  contents,
}: CoinNode): SuiCoinObject | 'skip' | undefined {
  if (!owner?.__typename) return undefined;
  if (owner.__typename !== 'AddressOwner') return 'skip';
  if (!version || !digest || !contents?.bcs) return undefined;
  return {
    coinObjectId: normalizeSuiAddress(address),
    version: String(version),
    digest,
    balance: readUint64(base64.decode(contents.bcs), SUI_ADDRESS_LENGTH),
  };
}

function toCoinPage({ address }: CoinsData): CoinPage | undefined {
  if (!address?.objects) return undefined;
  const { nodes, pageInfo } = address.objects;
  const parsed = nodes.map(toCoin);
  const nextCursor = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  if (parsed.includes(undefined) || nextCursor === undefined) return undefined;
  const coins = parsed.filter(
    (coin): coin is SuiCoinObject => coin !== undefined && coin !== 'skip',
  );
  return { coins, nextCursor };
}

export function balanceQuery(
  owner: string,
  coinType: string,
): GraphqlQuery<BalanceData, SuiBalanceBreakdown> {
  return { query: BALANCE_QUERY, variables: { owner, coinType }, read: toBalance };
}

export function coinsQuery(
  owner: string,
  coinType: string,
  cursor: string | null,
): GraphqlQuery<CoinsData, CoinPage> {
  const type = `0x2::coin::Coin<${coinType}>`;
  return { query: COINS_QUERY, variables: { owner, type, cursor }, read: toCoinPage };
}
