import { RpcError, TransportError } from '@zkpay/core';
import type { HttpAnswer } from '@zkpay/core/adapter-internal';
import { bytesToHex } from '@zkpay/core/bytes';
import { createHttpClient, type RpcClientOptions } from '../rpc-client.js';
import { chainIdentifierToNetworkRef } from './network.js';

export type Nullable<T> = T | null | undefined;

export interface SuiGraphqlOptions extends RpcClientOptions {
  /** Without it, nothing checks which network an endpoint serves. */
  readonly chainIdentifier?: string;
}

export interface GraphqlQuery<Data, Result> {
  readonly query: string;
  readonly variables?: Readonly<Record<string, unknown>>;
  /** `undefined` when the answer is incomplete, so that it never looks like an empty account. */
  readonly read: (data: Data) => Result | undefined;
}

export interface GraphqlClient {
  readonly ask: <Data, Result>(query: GraphqlQuery<Data, Result>) => Promise<Result>;
}

interface GraphqlBody {
  readonly data?: unknown;
  readonly errors?: readonly { readonly message?: string }[];
}

export const chainIdentifierQuery: GraphqlQuery<{ readonly chainIdentifier?: string }, string> = {
  query: 'query { chainIdentifier }',
  read: ({ chainIdentifier }) => chainIdentifier,
};

function readAnswer<Data, Result>(
  { origin, status, body }: HttpAnswer,
  read: GraphqlQuery<Data, Result>['read'],
): Result {
  const { data, errors = [] } = (body ?? {}) as GraphqlBody;
  if (errors.length > 0) {
    throw new RpcError(origin, { message: errors.map(({ message }) => message).join('; ') });
  }
  if (status !== 200) throw new TransportError(`HTTP ${String(status)} from ${origin}`);
  const result = read((data ?? {}) as Data);
  if (result === undefined) throw new TransportError(`Incomplete GraphQL answer from ${origin}`);
  return result;
}

function toNetworkId(chainIdentifier: string): string {
  return `sui:${bytesToHex(chainIdentifierToNetworkRef(chainIdentifier))}`;
}

export function createGraphqlClient(
  urls: string | readonly string[],
  { chainIdentifier, ...options }: SuiGraphqlOptions = {},
): GraphqlClient {
  const { query, read } = chainIdentifierQuery;
  const http = createHttpClient(urls, {
    ...options,
    network:
      chainIdentifier === undefined
        ? undefined
        : {
            expected: toNetworkId(chainIdentifier),
            request: { query },
            readNetwork: (answer) => toNetworkId(readAnswer(answer, read)),
          },
  });
  return {
    ask: ({ query, variables = {}, read }) =>
      http.postJson({ query, variables }, (answer) => readAnswer(answer, read)),
  };
}
