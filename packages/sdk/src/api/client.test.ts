import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeApi, refusal, type ApiReply } from '../../test/api/fake-api.js';
import { createApiClient, type ApiClientOptions, type ApiRequest } from './client.js';

const REGISTER: ApiRequest = {
  method: 'POST',
  path: '/v2/payments',
  body: { id: 'x' },
  idempotencyKey: 'idem-1',
};
const READ: ApiRequest = { method: 'GET', path: '/v2/payments/x' };
const AT_ONCE = { 'retry-after': '0' };
const OK = { body: { ok: true } };
const BUSY: ApiReply = { ...refusal(503, 'service_unavailable'), headers: AT_ONCE };

describe('the API client', () => {
  let api: FakeApi;

  beforeEach(async () => {
    api = await FakeApi.start();
  });
  afterEach(() => {
    vi.useRealTimers();
    api.close();
  });

  const request = (sent: ApiRequest, options: Partial<ApiClientOptions> = {}): Promise<unknown> =>
    createApiClient({ baseUrl: api.url, timeoutMs: 5_000, ...options }).request(sent);

  function reply(...replies: readonly ApiReply[]): void {
    api.intercept = () => replies[api.requests.length - 1] ?? replies.at(-1);
  }

  const waits = (): readonly number[] =>
    api.requests.slice(1).map((sent, i) => sent.receivedAt - (api.requests[i]?.receivedAt ?? 0));

  it('returns the JSON of a successful answer', async () => {
    reply(OK);

    await expect(request(READ)).resolves.toEqual({ ok: true });
  });

  it('sends the key, the idempotency key and the query', async () => {
    reply(OK);

    await request({ ...REGISTER, query: { limit: 5, cursor: 'a b' } }, { apiKey: 'zk_test_1' });

    expect(api.requests).toMatchObject([
      {
        method: 'POST',
        path: '/v2/payments?limit=5&cursor=a+b',
        headers: {
          authorization: 'Bearer zk_test_1',
          'idempotency-key': 'idem-1',
          'content-type': 'application/json',
        },
        body: { id: 'x' },
      },
    ]);
  });

  it('sends no key when there is none', async () => {
    reply(OK);

    await request(READ);

    expect(api.requests[0]?.headers).not.toHaveProperty('authorization');
    expect(api.requests[0]?.headers).not.toHaveProperty('idempotency-key');
  });

  it("throws the API's own error, whatever its code", async () => {
    reply(refusal(422, 'a_new_code', { param: 'id', details: { action: 'upgrade_sdk' } }));

    await expect(request(REGISTER)).rejects.toMatchObject({
      name: 'ZkpayApiError',
      status: 422,
      code: 'a_new_code',
      message: 'Refused with a_new_code',
      param: 'id',
      requestId: 'req_1',
      details: { action: 'upgrade_sdk' },
    });
    expect(api.requests).toHaveLength(1);
  });

  it.each([
    ['the page of a proxy', { status: 404, body: '<html>Not found</html>' }],
    ['JSON that is not from the API', { status: 404, body: { message: 'no route' } }],
  ])('reports %s as no answer of the API', async (_label, answer) => {
    reply({ ...answer, headers: AT_ONCE });

    await expect(request(READ)).rejects.toMatchObject({
      name: 'TransportError',
      message: `HTTP 404 from ${api.url}`,
    });
  });

  it('reports a successful answer that is not JSON', async () => {
    reply({ body: '<html>', headers: AT_ONCE });

    await expect(request(READ)).rejects.toMatchObject({
      name: 'TransportError',
      message: `The answer from ${api.url} is not JSON`,
    });
  });

  it.each<[string, ApiReply]>([
    ['a rate limit', { ...refusal(429, 'rate_limited'), headers: AT_ONCE }],
    ['a server error', BUSY],
    ['the error page of a proxy', { status: 502, body: '<html>', headers: AT_ONCE }],
    ['a lost connection', 'connection lost'],
  ])('tries again after %s', async (_label, failure) => {
    reply(failure, OK);

    await expect(request(REGISTER)).resolves.toEqual({ ok: true });
    expect(api.requests).toHaveLength(2);
    expect(api.requests[1]?.headers['idempotency-key']).toBe('idem-1');
  });

  it('does not try again when the key was used for another request', async () => {
    reply(refusal(409, 'idempotency_conflict'));

    await expect(request(REGISTER)).rejects.toMatchObject({ code: 'idempotency_conflict' });
    expect(api.requests).toHaveLength(1);
  });

  it('gives up after three attempts and throws the last error', async () => {
    reply(BUSY, BUSY, { ...refusal(500, 'internal_error'), headers: AT_ONCE });

    await expect(request(READ)).rejects.toMatchObject({ code: 'internal_error' });
    expect(api.requests).toHaveLength(3);
  });

  it('tries a POST again that is safe to repeat', async () => {
    reply('connection lost', OK);

    await expect(
      request({ method: 'POST', path: '/v2/payments', body: {}, canRepeat: true }),
    ).resolves.toEqual({ ok: true });
  });

  it('never repeats a POST that the API would do twice', async () => {
    reply(BUSY);

    await expect(request({ method: 'POST', path: '/v2/other', body: {} })).rejects.toMatchObject({
      code: 'service_unavailable',
    });
    expect(api.requests).toHaveLength(1);
  });

  it('waits longer before each further attempt', async () => {
    reply(refusal(503, 'service_unavailable'));

    await expect(request(READ)).rejects.toThrow();

    const [first = 0, second = 0] = waits();
    expect(first).toBeGreaterThanOrEqual(249);
    expect(second).toBeGreaterThanOrEqual(499);
  });

  it('waits as long as the API says, in seconds or until a time', async () => {
    const inTwoSeconds = new Date(Date.now() + 2_000).toUTCString();
    const refused = refusal(429, 'rate_limited');
    reply(
      { ...refused, headers: { 'retry-after': '1' } },
      { ...refused, headers: { 'retry-after': inTwoSeconds } },
      OK,
    );

    await request(READ);

    const [first = 0, second = 0] = waits();
    expect(first).toBeGreaterThanOrEqual(999);
    expect(second).toBeLessThan(1_100);
  });

  it('never waits longer than 30 seconds', async () => {
    const wait = vi.spyOn(globalThis, 'setTimeout').mockImplementation((run) => {
      (run as () => void)();
      return 0 as unknown as NodeJS.Timeout;
    });
    const answers = [
      Response.json(refusal(429, 'rate_limited').body, {
        status: 429,
        headers: { 'retry-after': '3600' },
      }),
      Response.json({ ok: true }),
    ];
    const fetch = () => Promise.resolve(answers.shift() ?? Response.error());

    await request(READ, { fetch });

    expect(wait.mock.calls.map(([, ms]) => ms)).toEqual([30_000]);
    wait.mockRestore();
  });

  it('logs a further attempt, without the key or the body', async () => {
    const warn = vi.fn();
    reply(BUSY, OK);

    await request(REGISTER, { apiKey: 'zk_test_1', logger: { warn } });

    expect(warn.mock.calls).toEqual([
      [
        'No usable answer from the zkpay API, trying again',
        { method: 'POST', path: '/v2/payments', attempt: 1 },
      ],
    ]);
  });

  it('does not take a mistake in the caller for a lost answer', async () => {
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;

    await expect(request({ ...REGISTER, body: cyclic })).rejects.toBeInstanceOf(TypeError);
  });
});
