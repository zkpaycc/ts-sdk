import { bytesToHex } from '@zkpay/core/bytes';
import { RpcError, TransportError } from '../errors.js';
import type { HttpAnswer } from '../http.js';
import { createHttpClient, type RpcClientOptions } from '../rpc-client.js';
import { chainIdentifierToNetworkRef } from './network.js';

/** Sui GraphQL answers with `null` for what it does not have. */
export type Nullable<T> = T | null | undefined;

export interface SuiGraphqlOptions extends RpcClientOptions {
  /** The client refuses every endpoint that serves another network. */
  readonly chainIdentifier?: string;
}

export interface GraphqlQuery<Data, Result> {
  readonly query: string;
  readonly variables?: Readonly<Record<string, unknown>>;
  /** `undefined` when the answer lacks what was asked for. */
  readonly read: (data: Data) => Result | undefined;
}

export interface GraphqlClient {
  /** Asks the next endpoint when an answer is incomplete, so that it never looks like an empty account. */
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
