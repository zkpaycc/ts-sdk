import { describe, expect, it } from 'vitest';
import { listNetworks } from './index.js';
import { getPublicRpcs, isSuiGraphqlUrl } from './public-rpcs.js';

describe('isSuiGraphqlUrl', () => {
  it('recognizes GraphQL endpoints and rejects fullnode RPC URLs', () => {
    expect(isSuiGraphqlUrl('https://graphql.mainnet.sui.io/graphql')).toBe(true);
    expect(isSuiGraphqlUrl('https://example.com/GRAPHQL?x=1')).toBe(true);
    expect(isSuiGraphqlUrl('https://fullnode.mainnet.sui.io:443')).toBe(false);
  });
});

describe('getPublicRpcs', () => {
  it.each(listNetworks().map(({ caip2 }) => caip2))('has a second node of %s', (caip2) => {
    expect(getPublicRpcs(caip2).length).toBeGreaterThanOrEqual(2);
  });

  it('filters Sui URLs by transport', () => {
    const graphql = getPublicRpcs('sui:mainnet', { transport: 'graphql' });
    const jsonRpc = getPublicRpcs('sui:mainnet', { transport: 'json-rpc' });
    const grpc = getPublicRpcs('sui:mainnet', { transport: 'grpc' });
    expect(graphql.every(isSuiGraphqlUrl)).toBe(true);
    expect(graphql.length).toBeGreaterThan(0);
    expect(jsonRpc.every((url) => !isSuiGraphqlUrl(url))).toBe(true);
    expect(jsonRpc.length).toBeGreaterThan(0);
    expect(grpc).toEqual(jsonRpc);
  });

  it.each(['unknown:1', '', 'constructor', '__proto__'])('has nothing for "%s"', (caip2) => {
    expect(getPublicRpcs(caip2)).toEqual([]);
  });

  it('gives a list that no caller can change', () => {
    const urls = getPublicRpcs('eip155:8453') as string[];
    expect(() => urls.push('https://example.com')).toThrow(TypeError);
  });
});
