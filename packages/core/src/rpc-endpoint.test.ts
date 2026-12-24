import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseRpcEndpoint } from './adapter-internal.js';

describe('parseRpcEndpoint', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the URL as given and names its origin', () => {
    const url = 'https://rpc.example:8443/v2/api-key?token=secret';
    expect(parseRpcEndpoint(url)).toEqual({ url, origin: 'https://rpc.example:8443' });
  });

  it('takes the origin of a relative URL from the page, as fetch does', () => {
    vi.stubGlobal('location', { href: 'https://shop.example/checkout?id=1' });
    expect(parseRpcEndpoint('/rpc')).toEqual({ url: '/rpc', origin: 'https://shop.example' });
  });

  it.each([
    ['is relative and there is no page', '/secret'],
    ['has no scheme', 'rpc.example/secret'],
    ['has a host and port but no scheme', 'localhost:8545/secret'],
    ['is not HTTP', 'wss://rpc.example/secret'],
    ['has a username', 'https://secret@rpc.example'],
    ['has a password', 'https://:secret@rpc.example'],
  ])('refuses a URL that %s, without repeating it', (_case, url) => {
    expect(() => parseRpcEndpoint(url)).toThrow(
      new RangeError('RPC URL must be an http:// or https:// URL without a username or password'),
    );
  });
});
