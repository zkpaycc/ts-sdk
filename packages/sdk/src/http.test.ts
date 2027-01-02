import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeApi } from '../test/api/fake-api.js';
import { sendRequest, type HttpAnswer, type HttpOptions } from '@zkpay/core/adapter-internal';

describe('sendRequest', () => {
  let server: FakeApi;

  beforeEach(async () => {
    server = await FakeApi.start();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    server.close();
  });

  function send(options: Partial<HttpOptions> = {}, request: RequestInit = {}): Promise<HttpAnswer> {
    const endpoint = { url: `${server.url}/v2?key=secret`, origin: server.url };
    return sendRequest(endpoint, request, { timeoutMs: 5_000, ...options });
  }

  it('returns the status, the headers and the JSON of an answer', async () => {
    server.intercept = () => ({ status: 503, headers: { 'retry-after': '2' }, body: { ok: false } });

    const { origin, status, headers, body } = await send();

    expect({ origin, status, body }).toEqual({ origin: server.url, status: 503, body: { ok: false } });
    expect(headers.get('retry-after')).toBe('2');
  });

  it.each(['<html>Bad gateway</html>', ''])('returns no body for an answer of "%s"', async (body) => {
    server.intercept = () => ({ body });

    expect((await send()).body).toBeUndefined();
  });

  it('sends the method, the headers and the body', async () => {
    server.intercept = () => ({ body: {} });

    await send({}, { method: 'POST', headers: { 'x-test': '1' }, body: '{"a":1}' });

    expect(server.requests).toMatchObject([
      { method: 'POST', path: '/v2?key=secret', headers: { 'x-test': '1' }, body: { a: 1 } },
    ]);
  });

  it.each([
    ['the connection is lost', 'connection lost'],
    ['no answer comes in time', 'no answer'],
  ] as const)('fails when %s, and names only the origin', async (_label, reply) => {
    server.intercept = () => reply;

    const sent = send({ timeoutMs: 100 });

    await expect(sent).rejects.toMatchObject({
      name: 'TransportError',
      code: 'TRANSPORT',
      message: expect.stringContaining(`No answer from ${server.url}: `) as string,
      cause: expect.any(Error) as Error,
    });
    await expect(sent).rejects.not.toThrow('secret');
  });

  it('says why a connection failed', async () => {
    const { url } = server;
    server.close();
    const sent = sendRequest({ url, origin: url }, {}, { timeoutMs: 5_000 });

    await expect(sent).rejects.toThrow(`No answer from ${url}: fetch failed (ECONNREFUSED)`);
  });

  it('calls the global fetch the way browsers and Workers want it', async () => {
    const answer = Response.json({ ok: true });
    vi.stubGlobal('fetch', function strictFetch(this: unknown) {
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      return Promise.resolve(answer);
    });

    await expect(send()).resolves.toMatchObject({ body: { ok: true } });
  });

  it('uses the fetch it is given', async () => {
    const answer = await send({ fetch: () => Promise.resolve(Response.json({ from: 'mine' })) });

    expect(answer.body).toEqual({ from: 'mine' });
    expect(server.requests).toEqual([]);
  });
});
