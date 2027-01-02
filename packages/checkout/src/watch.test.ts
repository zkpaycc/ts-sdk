import { IdError } from '@zkpay/core';
import type { MintedId, PayerPayment, Payment } from '@zkpay/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSocket, FakeWebSocket } from '../test/fake-socket.js';
import { mint, toPayment, toTransfer } from '../test/payment.js';
import { watchZkpayPayment, type WatchZkpayPaymentOptions } from './watch.js';

const POLL_MS = 5_000;

describe('watchZkpayPayment', () => {
  let minted: MintedId;
  let answer: () => Response | Promise<Response>;
  let stop: (() => void) | undefined;
  const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(answer()));
  const listeners = {
    onUpdate: vi.fn(),
    onSeen: vi.fn(),
    onPaid: vi.fn(),
    onTransfer: vi.fn(),
    onError: vi.fn(),
  };

  const start = (options: Partial<WatchZkpayPaymentOptions> = {}): void => {
    stop = watchZkpayPayment({
      paymentId: minted.id,
      apiBaseUrl: 'https://api.example/',
      realtimeBaseUrl: 'https://rt.example',
      fetchFn,
      WebSocketCtor: FakeWebSocket,
      ...listeners,
      ...options,
    });
  };
  const answerWith = (payment: unknown): void => {
    answer = () => Response.json(payment);
  };
  const receive = (changes: Partial<Payment> = {}, socket = FakeSocket.latest): void => {
    socket.receive({ payment: toPayment(minted, changes) });
  };
  const sequences = (): number[] =>
    (listeners.onUpdate.mock.calls as [PayerPayment][]).map(([{ sequence }]) => sequence);
  const settle = () => vi.advanceTimersByTimeAsync(0);

  beforeEach(async () => {
    minted = await mint({ amount: '10000000' });
    answerWith(toPayment(minted));
    FakeSocket.opened = [];
    FakeSocket.isBlocked = false;
    vi.spyOn(Math, 'random').mockReturnValue(1);
    vi.useFakeTimers();
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('reads the payment and listens to its socket', async () => {
    start();
    await settle();

    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
      `https://api.example/v2/payments/${minted.id}`,
    ]);
    expect(FakeSocket.latest.url).toBe(`wss://rt.example/v2/payments/${minted.id}/ws`);
    expect(sequences()).toEqual([0]);
  });

  it('asks the public servers of zkpay when it gets no others', () => {
    start({ apiBaseUrl: undefined, realtimeBaseUrl: undefined });

    expect(fetchFn.mock.calls[0]?.[0]).toBe(`https://api.zkpay.cc/v2/payments/${minted.id}`);
    expect(FakeSocket.latest.url).toBe(`wss://rt.zkpay.cc/v2/payments/${minted.id}/ws`);
  });

  it('takes null for an option that is not set', async () => {
    vi.stubGlobal('fetch', fetchFn);
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const unset = { apiBaseUrl: null, realtimeBaseUrl: null, pollIntervalMs: null, fetchFn: null, WebSocketCtor: null };
    start(unset as unknown as Partial<WatchZkpayPaymentOptions>);
    await vi.advanceTimersByTimeAsync(POLL_MS);

    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual(
      Array.from({ length: 2 }, () => `https://api.zkpay.cc/v2/payments/${minted.id}`),
    );
    expect(FakeSocket.latest.url).toContain('wss://rt.zkpay.cc/');
  });

  it('takes the id as a QR code or a form hands it over', async () => {
    start({ paymentId: ` ${minted.id.toUpperCase()}\n` });
    await settle();

    expect(fetchFn.mock.calls[0]?.[0]).toBe(`https://api.example/v2/payments/${minted.id}`);
    expect(sequences()).toEqual([0]);
  });

  it('refuses text that is no payment id before it asks anybody', () => {
    expect(() => {
      start({ paymentId: 'zkpay1abc' });
    }).toThrow(IdError);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  describe('while the socket is open', () => {
    beforeEach(async () => {
      start();
      await settle();
      FakeSocket.latest.open();
      await settle();
    });

    it('reports each state once and never goes back to an older one', () => {
      for (const sequence of [2, 1, 2, 3]) receive({ sequence });

      expect(sequences()).toEqual([0, 2, 3]);
    });

    it('reports seen and paid once each', () => {
      const paid = { status: 'paid', amount_status: 'paid' };
      receive({ status: 'seen', sequence: 1 });
      expect(listeners.onSeen).toHaveBeenCalledTimes(1);
      expect(listeners.onPaid).not.toHaveBeenCalled();

      receive({ ...paid, sequence: 2 });
      receive({ ...paid, sequence: 3 });
      expect(listeners.onSeen).toHaveBeenCalledTimes(1);
      expect(listeners.onPaid).toHaveBeenCalledTimes(1);
    });

    it('reports seen once the whole amount is on its way, whatever the status says', () => {
      receive({ sequence: 1, received: { confirmed: '0', pending: '9000000' } });
      expect(listeners.onSeen).not.toHaveBeenCalled();

      receive({ sequence: 2, received: { confirmed: '0', pending: '10000000' } });
      expect(listeners.onSeen).toHaveBeenCalledOnce();
    });

    it('reports each of two transfers in one transaction', () => {
      const transfers = ['log:0', 'log:1'].map((source) => toTransfer({ source }));
      receive({ sequence: 1, transfers });

      expect(listeners.onTransfer.mock.calls.map(([transfer]) => transfer as unknown)).toEqual(transfers);
    });

    it('reports a transfer again only when its status changes', () => {
      const detected = toTransfer();
      const confirmed = toTransfer({ status: 'confirmed' });
      for (const [index, transfer] of [detected, detected, confirmed].entries()) {
        receive({ sequence: index + 1, transfers: [transfer] });
      }

      expect(listeners.onTransfer.mock.calls.map(([transfer]) => transfer as unknown)).toEqual([
        detected,
        confirmed,
      ]);
    });

    it('does not poll', async () => {
      fetchFn.mockClear();
      await vi.advanceTimersByTimeAsync(3 * POLL_MS);

      expect(fetchFn).not.toHaveBeenCalled();
    });

    it('keeps the connection awake', async () => {
      await vi.advanceTimersByTimeAsync(25_000);

      expect(FakeSocket.latest.sent).toEqual(['ping']);
    });

    it('accepts the full version 2 realtime payment.updated envelope', () => {
      const payment = toPayment(minted, { sequence: 2 });
      FakeSocket.latest.receive({
        version: 2,
        id: 'evt_v2_envelope',
        type: 'payment.updated',
        payment,
      });

      expect(sequences()).toEqual([0, 2]);
    });

    it.each(['pong', 'not json', 'null', '{"type":"a-later-message"}'])(
      'ignores a message without a payment: %s',
      (message) => {
        FakeSocket.latest.receive(message);

        expect(listeners.onError).not.toHaveBeenCalled();
      },
    );

    it('refuses a payment that disagrees with its own id', () => {
      receive({ sequence: 1, amount: '1' });

      expect(sequences()).toEqual([0]);
      expect(listeners.onError).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'DestinationMismatchError', field: 'amount' }),
      );
    });

    it('lets an error of the page itself through', async () => {
      const failure = new Error('A bug of the page');
      listeners.onUpdate.mockImplementationOnce(() => {
        throw failure;
      });
      const onUncaught = vi.fn();
      process.once('uncaughtException', onUncaught);
      receive({ sequence: 1 });
      await settle();
      process.off('uncaughtException', onUncaught);

      expect(onUncaught).toHaveBeenCalledExactlyOnceWith(failure, 'uncaughtException');
      expect(listeners.onError).not.toHaveBeenCalled();
    });
  });

  it('reads once more when the socket opens, because it does not repeat what it missed', async () => {
    start();
    await settle();
    answerWith(toPayment(minted, { sequence: 1 }));
    FakeSocket.latest.open();
    await settle();

    expect(sequences()).toEqual([0, 1]);
  });

  it('polls until the socket opens', async () => {
    start();
    await settle();
    answerWith(toPayment(minted, { sequence: 1 }));
    await vi.advanceTimersByTimeAsync(POLL_MS);

    expect(sequences()).toEqual([0, 1]);
  });

  it('waits for a slow answer and asks nothing else until it is there', async () => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    answer = () => promise;
    start();
    await vi.advanceTimersByTimeAsync(2 * POLL_MS);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    resolve(Response.json(toPayment(minted)));
    await settle();
    expect(sequences()).toEqual([0]);
  });

  it('keeps polling until the API answered after the socket opened', async () => {
    start();
    await settle();
    answer = () => new Response('{}', { status: 503 });
    FakeSocket.latest.open();
    await settle();
    expect(sequences()).toEqual([0]);

    answerWith(toPayment(minted, { sequence: 4 }));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(sequences()).toEqual([0, 4]);
    fetchFn.mockClear();
    await vi.advanceTimersByTimeAsync(2 * POLL_MS);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('reads again after a failure also when the page fails on hearing of it', async () => {
    start();
    await settle();
    answer = () => new Response('{}', { status: 503 });
    listeners.onError.mockImplementationOnce(() => {
      throw new Error('A bug of the page');
    });
    const onUnhandled = vi.fn();
    process.once('unhandledRejection', onUnhandled);
    FakeSocket.latest.open();
    await settle();
    await vi.waitFor(() => {
      expect(onUnhandled).toHaveBeenCalledOnce();
    });

    answerWith(toPayment(minted, { sequence: 3 }));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(sequences()).toEqual([0, 3]);
  });

  it('reads again after the socket opened when the page failed on the read before', async () => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    answer = () => promise;
    listeners.onUpdate.mockImplementationOnce(() => {
      throw new Error('A bug of the page');
    });
    const onUnhandled = vi.fn();
    process.once('unhandledRejection', onUnhandled);
    start();
    FakeSocket.latest.open();
    answerWith(toPayment(minted, { sequence: 5 }));
    resolve(Response.json(toPayment(minted)));
    await settle();
    await vi.waitFor(() => {
      expect(onUnhandled).toHaveBeenCalledOnce();
    });

    expect(sequences()).toEqual([0, 5]);
  });

  describe('when it loses the socket', () => {
    it('polls until it is connected again', async () => {
      start();
      FakeSocket.latest.open();
      await settle();
      FakeSocket.latest.drop();
      answerWith(toPayment(minted, { sequence: 3 }));
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(sequences()).toEqual([0, 3]);
      expect(FakeSocket.opened).toHaveLength(2);

      answerWith(toPayment(minted, { sequence: 7 }));
      FakeSocket.latest.open();
      await settle();
      expect(sequences()).toEqual([0, 3, 7]);
      fetchFn.mockClear();
      await vi.advanceTimersByTimeAsync(2 * POLL_MS);
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it('polls when the browser does not allow the socket, and tries it again', async () => {
      FakeSocket.isBlocked = true;
      start();
      await settle();
      answerWith(toPayment(minted, { sequence: 1 }));
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(sequences()).toEqual([0, 1]);

      FakeSocket.isBlocked = false;
      await vi.advanceTimersByTimeAsync(8_000);
      expect(FakeSocket.opened).toHaveLength(1);
    });

    it.each([
      ['when the server is gone', false],
      ['also when the server drops each connection that it accepts', true],
    ])('waits longer after each failure, 30 seconds at most, %s', async (_, isAccepted) => {
      start();
      for (const pause of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
        const attempts = FakeSocket.opened.length;
        if (isAccepted) FakeSocket.latest.open();
        FakeSocket.latest.drop();
        await vi.advanceTimersByTimeAsync(pause - 1);
        expect(FakeSocket.opened).toHaveLength(attempts);
        await vi.advanceTimersByTimeAsync(1);
        expect(FakeSocket.opened).toHaveLength(attempts + 1);
      }
    });

    it('connects again quickly after a connection that lasted', async () => {
      start();
      FakeSocket.latest.drop();
      await vi.advanceTimersByTimeAsync(1_000);
      FakeSocket.latest.drop();
      await vi.advanceTimersByTimeAsync(2_000);
      FakeSocket.latest.open();
      await vi.advanceTimersByTimeAsync(25_000);
      const attempts = FakeSocket.opened.length;
      FakeSocket.latest.drop();
      await vi.advanceTimersByTimeAsync(1_000);

      expect(FakeSocket.opened).toHaveLength(attempts + 1);
    });

    it.each([
      [0, 500],
      [1, 1_000],
    ])('does not come back together with all other pages: %d', async (random, pause) => {
      vi.spyOn(Math, 'random').mockReturnValue(random);
      start();
      FakeSocket.latest.drop();
      await vi.advanceTimersByTimeAsync(pause - 1);
      expect(FakeSocket.opened).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(FakeSocket.opened).toHaveLength(2);
    });

    it('notices when the server no longer answers', async () => {
      start();
      FakeSocket.latest.open();
      await settle();
      const silent = FakeSocket.latest;
      silent.isSilent = true;
      await vi.advanceTimersByTimeAsync(25_000);
      answerWith(toPayment(minted, { sequence: 9 }));
      await vi.advanceTimersByTimeAsync(25_000 + POLL_MS);

      expect(silent.isClosed).toBe(true);
      expect(silent.sent).toEqual(['ping']);
      expect(FakeSocket.opened).toHaveLength(2);
      expect(sequences()).toEqual([0, 9]);
    });
  });

  describe('when the API does not answer', () => {
    const hangUntilAborted = (): void => {
      fetchFn.mockImplementationOnce(
        (_, init) =>
          new Promise((_resolve, reject) => {
            const { signal } = init ?? {};
            signal?.addEventListener('abort', () => {
              reject(signal.reason as Error);
            });
          }),
      );
    };

    it('gives up after 12 seconds and asks again', async () => {
      hangUntilAborted();
      start();
      await vi.advanceTimersByTimeAsync(11_999);
      expect(listeners.onError).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);

      expect(listeners.onError).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'TransportError',
          message: 'No usable answer from https://api.example/',
          cause: expect.objectContaining({ name: 'TimeoutError' }) as unknown,
        }),
      );
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(sequences()).toEqual([0]);
    });

    it('goes on when the fetch of the page ignores the timeout', async () => {
      fetchFn.mockImplementationOnce(() => new Promise(() => undefined));
      start();
      await vi.advanceTimersByTimeAsync(12_000 + POLL_MS);

      expect(sequences()).toEqual([0]);
    });

    it('ends the request when the page stops it', () => {
      hangUntilAborted();
      start();
      stop?.();

      expect(fetchFn.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    });

    it.each<[string, () => Response | Promise<Response>, string]>([
      ['a refusal', () => new Response('{}', { status: 404 }), 'HTTP 404 from https://api.example/'],
      ['a lost connection', () => Promise.reject(new TypeError('Failed to fetch')), 'No usable answer'],
      ['text that is no JSON', () => new Response('<html>'), 'No usable answer'],
    ])('reports %s as a TransportError and goes on', async (_, failure, message) => {
      answer = failure;
      start();
      await settle();
      expect(listeners.onError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          name: 'TransportError',
          message: expect.stringContaining(message) as string,
        }),
      );

      answerWith(toPayment(minted));
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(sequences()).toEqual([0]);
    });

    it.each(['open', 'closed'])('asks less often, once a minute in the end, socket %s', async (socket) => {
      answer = () => new Response('{}', { status: 404 });
      start();
      if (socket === 'open') FakeSocket.latest.open();
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      fetchFn.mockClear();
      await vi.advanceTimersByTimeAsync(10 * 60_000);

      expect(fetchFn).toHaveBeenCalledTimes(10);
    });

    it('waits as long as the API says', async () => {
      answer = () => new Response('{}', { status: 429, headers: { 'retry-after': '30' } });
      start();
      await settle();
      FakeSocket.latest.open();
      await vi.advanceTimersByTimeAsync(29_000);
      expect(fetchFn).toHaveBeenCalledTimes(1);

      answerWith(toPayment(minted));
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(sequences()).toEqual([0]);
    });
  });

  it('connects no more when it is stopped between two attempts', async () => {
    start();
    FakeSocket.latest.drop();
    stop?.();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(FakeSocket.opened).toHaveLength(1);
  });

  it('names an API behind the own server of the shop', async () => {
    answer = () => new Response('{}', { status: 503 });
    start({ apiBaseUrl: '/zkpay' });
    await settle();

    expect(listeners.onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'HTTP 503 from /zkpay' }),
    );
  });

  it('reports nothing more once the page stops it in a callback', async () => {
    const paid = { status: 'paid', amount_status: 'paid', transfers: [toTransfer()] };
    answerWith(toPayment(minted, paid));
    listeners.onUpdate.mockImplementationOnce(() => stop?.());
    start();
    await settle();

    expect(listeners.onUpdate).toHaveBeenCalledOnce();
    expect(listeners.onTransfer).not.toHaveBeenCalled();
    expect(listeners.onPaid).not.toHaveBeenCalled();
  });

  it('is silent after it was stopped', async () => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    answer = () => promise;
    start();
    const socket = FakeSocket.latest;
    socket.open();
    stop?.();
    resolve(Response.json(toPayment(minted)));
    receive({}, socket);
    socket.drop();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(socket.isClosed).toBe(true);
    expect(socket.sent).toEqual([]);
    expect(FakeSocket.opened).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(listeners.onUpdate).not.toHaveBeenCalled();
    expect(listeners.onError).not.toHaveBeenCalled();
  });
});
