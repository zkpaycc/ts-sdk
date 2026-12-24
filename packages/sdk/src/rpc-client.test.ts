import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHttpClient, createJsonRpcClient } from './rpc-client.js';

const FIRST = 'https://first.example/v2/secret-key';
const SECOND = 'https://second.example/rpc';

describe('createJsonRpcClient', () => {
  const fetchMock = vi.fn<typeof globalThis.fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
  });

  function client(urls: string | readonly string[] = [FIRST, SECOND]) {
    return createJsonRpcClient(urls, { fetch: fetchMock, timeoutMs: 20 });
  }

  it('posts a JSON-RPC 2.0 request and returns the result', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ result: '0x1' }));

    await expect(client().call('eth_chainId', ['latest'])).resolves.toBe('0x1');

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(FIRST);
    expect(JSON.parse(init?.body as string)).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_chainId',
      params: ['latest'],
    });
  });

  it('returns a null result, which is an answer', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ result: null, error: null }));
    await expect(client().call('m', [])).resolves.toBeNull();
  });

  it.each([
    ['an HTTP error', () => Promise.resolve(new Response(null, { status: 503 }))],
    ['a JSON-RPC error', () => Promise.resolve(Response.json({ error: { code: -1 } }))],
    ['a missing result', () => Promise.resolve(Response.json({}))],
    ['a body that is not JSON', () => Promise.resolve(new Response('<html>'))],
    ['a network failure', () => Promise.reject(new TypeError('fetch failed'))],
  ])('asks the next endpoint after %s', async (_name, fail) => {
    fetchMock.mockImplementationOnce(fail).mockResolvedValueOnce(Response.json({ result: 7 }));

    await expect(client().call('m', [])).resolves.toBe(7);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([FIRST, SECOND]);
  });

  it('gives up on an endpoint that does not answer in time', async () => {
    fetchMock.mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason as Error);
          });
        }),
    );
    await expect(client(FIRST).call('m', [])).rejects.toThrow(
      'No answer from https://first.example: ',
    );
  });

  it('throws the last error, without the path that can hold an API key', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(client([SECOND, FIRST]).call('m', [])).rejects.toThrow(
      new Error('HTTP 401 from https://first.example'),
    );
  });
});

describe('createHttpClient', () => {
  it('refuses an empty endpoint list', () => {
    expect(() => createHttpClient([])).toThrow(RangeError);
  });
});
