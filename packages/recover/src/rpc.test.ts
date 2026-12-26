import { describe, expect, it } from 'vitest';
import { isSuiGraphqlUrl, missingRpcError, parseRpcUrl, suggestRpcs } from './rpc.js';

describe('parseRpcUrl', () => {
  it('takes an http or https URL as it is', () => {
    expect(parseRpcUrl('rpc', ' http://127.0.0.1:8545/key?x=1 ')).toBe(
      'http://127.0.0.1:8545/key?x=1',
    );
  });

  it.each([
    ['a username and password', 'https://user:SECRET@rpc.example.test'],
    ['a username only', 'https://SECRET@rpc.example.test'],
    ['an invalid port', 'https://rpc.example.test:99999/SECRET'],
    ['no scheme', 'user:SECRET@rpc.example.test'],
    ['another scheme', 'ftp://rpc.example.test/SECRET'],
  ])('refuses a URL with %s and does not repeat it', (_name, url) => {
    const parse = () => parseRpcUrl('history-rpc', url);
    expect(parse).toThrow('Option --history-rpc must be an http:// or https:// URL');
    expect(parse).not.toThrow('SECRET');
  });
});

describe('isSuiGraphqlUrl', () => {
  it.each([
    ['https://graphql.testnet.sui.io/graphql', true],
    ['https://graphql.testnet.sui.io/graphql/?key=1', true],
    ['https://fullnode.testnet.sui.io:443', false],
    ['https://graphql.testnet.sui.io', false],
  ])('%s: %s', (url, expected) => {
    expect(isSuiGraphqlUrl(url)).toBe(expected);
  });
});

describe('suggestions for --rpc', () => {
  it('name public endpoints of the network', () => {
    const { message } = missingRpcError('eip155:84532');
    expect(message).toMatch(/^Pass --rpc with an RPC URL of eip155:84532\.\n/);
    expect(message).toMatch(/\n {2}--rpc https:\/\//);
  });

  it('leave out the GraphQL URLs of Sui, which cannot sweep', () => {
    const suggestions = suggestRpcs('sui:testnet');
    expect(suggestions.length).toBeGreaterThan(1);
    expect(suggestions.join('\n')).not.toContain('graphql');
  });

  it('are missing for a network that nobody listed', () => {
    expect(missingRpcError('eip155:31337').message).toBe(
      'Pass --rpc with an RPC URL of eip155:31337.',
    );
  });
});
