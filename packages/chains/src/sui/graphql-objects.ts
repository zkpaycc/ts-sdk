import { base64 } from '@scure/base';
import { TransportError } from '@zkpay/core';
import type { SuiCoinMetadata, SuiObjectInfo } from '../types.js';
import { normalizeSuiAddress } from './address.js';
import type { SuiObjectMetadata } from './anchor.js';
import type { GraphqlQuery, Nullable } from './graphql.js';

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

interface TransactionNode {
  readonly transactionBcs?: Nullable<string>;
}

interface PackageNode {
  readonly previousTransaction?: Nullable<TransactionNode>;
}

const OBJECT_QUERY = `
query ($id: SuiAddress!) {
  object(address: $id) {
    address
    owner { __typename }
    asMoveObject { contents { type { repr } bcs } }
  }
}`;

const PUBLISH_QUERY = `
query ($id: SuiAddress!) {
  object(address: $id) { previousTransaction { transactionBcs } }
}`;

const TRANSACTION_QUERY = `
query ($digest: String!) {
  transaction(digest: $digest) { transactionBcs }
}`;

function toObjectInfo({ address, owner, asMoveObject }: ObjectNode): SuiObjectInfo | undefined {
  if (!owner) return undefined;
  const type = asMoveObject?.contents?.type;
  const bcs = asMoveObject?.contents?.bcs;
  const content: SuiObjectMetadata = {
    ownerType: owner.__typename,
    ...(typeof bcs === 'string' ? { bcs: base64.decode(bcs) } : {}),
  };
  return {
    objectId: normalizeSuiAddress(address),
    ...(type ? { type: type.repr } : {}),
    content,
  };
}

const readBytes = (transaction: Nullable<TransactionNode>): Uint8Array | undefined =>
  transaction?.transactionBcs ? base64.decode(transaction.transactionBcs) : undefined;

function readPublish({ previousTransaction }: PackageNode): Uint8Array {
  const bytes = readBytes(previousTransaction);
  if (bytes !== undefined) return bytes;
  throw new TransportError('The transaction that published the package could not be read');
}

/** `null` says that the object does not exist. An absent field says nothing. */
export function objectQuery(
  id: string,
): GraphqlQuery<{ readonly object?: ObjectNode | null }, SuiObjectInfo | null> {
  return {
    query: OBJECT_QUERY,
    variables: { id },
    read: ({ object }) => object && toObjectInfo(object),
  };
}

export function publishQuery(
  packageId: string,
): GraphqlQuery<{ readonly object?: PackageNode | null }, Uint8Array | null> {
  return {
    query: PUBLISH_QUERY,
    variables: { id: packageId },
    read: ({ object }) => object && readPublish(object),
  };
}

export function transactionQuery(
  digest: string,
): GraphqlQuery<{ readonly transaction?: Nullable<TransactionNode> }, Uint8Array> {
  return {
    query: TRANSACTION_QUERY,
    variables: { digest },
    read: ({ transaction }) => readBytes(transaction),
  };
}

interface CoinMetadataNode {
  readonly decimals?: Nullable<number>;
  readonly symbol?: Nullable<string>;
  readonly name?: Nullable<string>;
}

const COIN_METADATA_QUERY = `
query ($coinType: String!) {
  coinMetadata(coinType: $coinType) { decimals symbol name }
}`;

export function coinMetadataQuery(
  coinType: string,
): GraphqlQuery<{ readonly coinMetadata?: CoinMetadataNode | null }, SuiCoinMetadata | null> {
  return {
    query: COIN_METADATA_QUERY,
    variables: { coinType },
    read: ({ coinMetadata }) => {
      if (coinMetadata === null) return null;
      if (coinMetadata?.decimals === undefined || coinMetadata.decimals === null) return undefined;
      return {
        decimals: coinMetadata.decimals,
        ...(coinMetadata.symbol ? { symbol: coinMetadata.symbol } : {}),
        ...(coinMetadata.name ? { name: coinMetadata.name } : {}),
      };
    },
  };
}
