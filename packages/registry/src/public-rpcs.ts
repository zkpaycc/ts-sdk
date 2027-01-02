import data from '../public-rpcs.json' with { type: 'json' };
import { deepFreeze } from './freeze.js';

export type RpcTransportFilter = 'json-rpc' | 'graphql' | 'grpc';

export interface PublicRpcsOptions {
  readonly transport?: RpcTransportFilter;
}

const SUI_GRAPHQL_RE = /\/graphql\b/i;

export function isSuiGraphqlUrl(url: string): boolean {
  return SUI_GRAPHQL_RE.test(url);
}

const urlsByNetwork = new Map(Object.entries<readonly string[]>(deepFreeze(data).networks));

/** `SNAPSHOT_SHA256` does not cover these, so that a dead one can be replaced. */
export function getPublicRpcs(caip2: string, options?: PublicRpcsOptions): readonly string[] {
  const urls = urlsByNetwork.get(caip2) ?? [];
  const transport = options?.transport;
  if (transport === undefined) return urls;
  if (transport === 'graphql') return Object.freeze(urls.filter(isSuiGraphqlUrl));
  if (transport === 'json-rpc') return Object.freeze(urls.filter((url) => !isSuiGraphqlUrl(url)));
  if (caip2.startsWith('sui:')) return Object.freeze(urls.filter((url) => !isSuiGraphqlUrl(url)));
  return urls;
}
