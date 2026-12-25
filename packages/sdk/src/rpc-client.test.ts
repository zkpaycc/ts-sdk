import { afterEach, describe, expect, it } from 'vitest';
import {
  startJsonRpcServer,
  type AnswerCall,
  type JsonRpcReply,
  type JsonRpcServer,
} from '../test/json-rpc-server.js';
import { RpcError, TransportError, WrongNetworkError } from './errors.js';
import { createHttpClient, createJsonRpcClient } from './rpc-client.js';

const servers: JsonRpcServer[] = [];

async function serve(answer: AnswerCall): Promise<JsonRpcServer> {
  const server = await startJsonRpcServer(answer);
  servers.push(server);
  return server;
}

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

describe('createJsonRpcClient', () => {
  const call = { method: 'eth_call', params: ['latest'] };

  it('returns the result of the method it asks for', async () => {
    const server = await serve(() => ({ result: '0x1' }));

    await expect(createJsonRpcClient(server.url).request(call)).resolves.toBe('0x1');
    expect(server.calls).toEqual([call]);
  });

  it('sends an empty parameter list when the method needs none', async () => {
    const server = await serve(() => ({ result: '0x1' }));

    await createJsonRpcClient(server.url).request({ method: 'eth_chainId' });
    expect(server.calls).toEqual([{ method: 'eth_chainId', params: [] }]);
  });

  it('returns a null result, which is an answer', async () => {
    const server = await serve(() => ({ result: null }));
    await expect(createJsonRpcClient(server.url).request(call)).resolves.toBeNull();
  });

  it.each<[string, JsonRpcReply]>([
    ['an HTTP error', { status: 503 }],
    ['a JSON-RPC error', { error: { code: -32_000, message: 'header not found' } }],
    ['a missing result', { status: 200, text: '{}' }],
    ['a body that is not JSON', { status: 200, text: '<html>' }],
    ['a lost connection', 'connection lost'],
    ['no answer in time', 'no answer'],
  ])('asks the next endpoint after %s', async (_name, reply) => {
    const first = await serve(() => reply);
    const second = await serve(() => ({ result: 7 }));
    const client = createJsonRpcClient([first.url, second.url], { timeoutMs: 100 });

    await expect(client.request(call)).resolves.toBe(7);
    expect(first.calls).toHaveLength(1);
  });

  it('throws what the node answered, with its code and data', async () => {
    const error = { code: 3, message: 'execution reverted', data: '0x12' };
    const server = await serve(() => ({ error }));

    const failure = createJsonRpcClient(server.url).request(call);
    await expect(failure).rejects.toBeInstanceOf(RpcError);
    await expect(failure).rejects.toMatchObject({
      message: `${server.url} answered: execution reverted`,
      rpcCode: 3,
      data: '0x12',
    });
  });

  it('takes the words of the node from an HTTP 400', async () => {
    const { url } = await serve(() => ({ error: { message: 'invalid argument' }, status: 400 }));
    await expect(createJsonRpcClient(url).request(call)).rejects.toThrow(
      `${url} answered: invalid argument`,
    );
  });

  it.each<[string, JsonRpcReply, string]>([
    ['HTTP 401 without a body', { status: 401 }, 'HTTP 401 from ORIGIN'],
    ['HTTP 502 with an error page', { status: 502, text: '<html>' }, 'HTTP 502 from ORIGIN'],
    ['an answer without a result', { status: 200, text: '{}' }, 'No JSON-RPC result from ORIGIN'],
  ])('reports %s as a transport error', async (_name, reply, message) => {
    const { url } = await serve(() => reply);

    const failure = createJsonRpcClient(url).request(call);
    await expect(failure).rejects.toBeInstanceOf(TransportError);
    await expect(failure).rejects.toThrow(message.replace('ORIGIN', url));
  });

  it('counts a server error as no answer, even when its body is JSON-RPC', async () => {
    const { url } = await serve(() => ({ error: { message: 'overloaded' }, status: 503 }));
    await expect(createJsonRpcClient(url).request(call)).rejects.toThrow(
      new TransportError(`HTTP 503 from ${url}`),
    );
  });

  it('names only the origin, because the path can hold an API key', async () => {
    const { url } = await serve(() => 'connection lost');

    const failure = createJsonRpcClient(`${url}/v2/secret-key?token=secret`).request(call);
    await expect(failure).rejects.toThrow(`No answer from ${url}: `);
    await expect(failure).rejects.not.toThrow('secret');
  });

  it('throws the error of the last endpoint', async () => {
    const first = await serve(() => ({ status: 500 }));
    const last = await serve(() => ({ status: 401 }));

    await expect(createJsonRpcClient([first.url, last.url]).request(call)).rejects.toThrow(
      `HTTP 401 from ${last.url}`,
    );
  });

  describe('with a network', () => {
    const network = {
      expected: 'eip155:1',
      method: 'eth_chainId',
      toNetwork: (id: unknown) => `eip155:${String(id)}`,
    };

    function serveChain(chainId: number, result = `from chain ${String(chainId)}`) {
      return serve(({ method }) => ({ result: method === 'eth_chainId' ? chainId : result }));
    }

    it('refuses an endpoint that serves another one', async () => {
      const { url, calls } = await serveChain(137);

      const failure = createJsonRpcClient(url, { network }).request(call);
      await expect(failure).rejects.toThrow(new WrongNetworkError(url, 'eip155:1', 'eip155:137'));
      expect(calls.map(({ method }) => method)).toEqual(['eth_chainId']);
    });

    it('asks the next endpoint when the first serves another one', async () => {
      const wrong = await serveChain(137);
      const right = await serveChain(1);
      const client = createJsonRpcClient([wrong.url, right.url], { network });

      await expect(client.request(call)).resolves.toBe('from chain 1');
    });

    it('checks an endpoint only once', async () => {
      const { url, calls } = await serveChain(1);
      const client = createJsonRpcClient(url, { network });

      await Promise.all([client.request(call), client.request(call)]);
      await client.request(call);
      expect(calls.filter(({ method }) => method === 'eth_chainId')).toHaveLength(1);
    });

    it('checks again after a check that got no answer', async () => {
      let isUp = false;
      const { url } = await serve(({ method }) => {
        if (!isUp) return { status: 503 };
        return { result: method === 'eth_chainId' ? 1 : 'up' };
      });
      const client = createJsonRpcClient(url, { network });
      await expect(client.request(call)).rejects.toThrow('HTTP 503');

      isUp = true;
      await expect(client.request(call)).resolves.toBe('up');
    });
  });
});

describe('createHttpClient', () => {
  it('refuses an empty endpoint list', () => {
    expect(() => createHttpClient([])).toThrow(RangeError);
  });

  it('refuses a URL that fetch cannot request, without repeating it', () => {
    expect(() => createHttpClient(['https://rpc.example', 'rpc.example/api-key'])).toThrow(
      new RangeError('RPC URL must be an http:// or https:// URL without a username or password'),
    );
  });
});
