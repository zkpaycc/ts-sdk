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
    vi.useFakeTimers();
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    vi.useRealTimers();
    vi.clearAllMocks();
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

  it('polls after the socket closed, connects again and then stops to poll', async () => {
    start();
    FakeSocket.latest.open();
    await settle();
    FakeSocket.latest.drop();
    expect(FakeSocket.opened).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(FakeSocket.opened).toHaveLength(2);

    answerWith(toPayment(minted, { sequence: 7 }));
    FakeSocket.latest.open();
    await settle();
    expect(sequences()).toEqual([0, 7]);
    fetchFn.mockClear();
    await vi.advanceTimersByTimeAsync(2 * POLL_MS);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('waits longer after each failed connection', async () => {
    start();
    for (let failures = 0; failures < 4; failures += 1) {
      const attempts = FakeSocket.opened.length;
      FakeSocket.latest.drop();
      await vi.advanceTimersByTimeAsync(750 * 2 ** failures);
      expect(FakeSocket.opened).toHaveLength(attempts);
      await vi.advanceTimersByTimeAsync(500 * 2 ** failures);
      expect(FakeSocket.opened).toHaveLength(attempts + 1);
    }
  });

  it('waits longer too when the server drops each connection that it accepts', async () => {
    start();
    for (let failures = 0; failures < 4; failures += 1) {
      const attempts = FakeSocket.opened.length;
      FakeSocket.latest.open();
      FakeSocket.latest.drop();
      await vi.advanceTimersByTimeAsync(750 * 2 ** failures);
      expect(FakeSocket.opened).toHaveLength(attempts);
      await vi.advanceTimersByTimeAsync(500 * 2 ** failures);
    }
  });

  it('connects again quickly after a connection that lasted', async () => {
    start();
    FakeSocket.latest.drop();
    await vi.advanceTimersByTimeAsync(1_250);
    FakeSocket.latest.drop();
    await vi.advanceTimersByTimeAsync(2_500);
    FakeSocket.latest.open();
    await vi.advanceTimersByTimeAsync(25_000);
    const attempts = FakeSocket.opened.length;
    FakeSocket.latest.drop();
    await vi.advanceTimersByTimeAsync(1_250);

    expect(FakeSocket.opened).toHaveLength(attempts + 1);
  });

  it('reports a refused read and goes on', async () => {
    answer = () => new Response('{}', { status: 404 });
    start();
    await settle();
    expect(listeners.onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'HTTP 404 from https://api.example' }),
    );

    answerWith(toPayment(minted));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(sequences()).toEqual([0]);
  });

  it('is silent after it was stopped', async () => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    answer = () => promise;
    start();
    const socket = FakeSocket.latest;
    stop?.();
    resolve(Response.json(toPayment(minted)));
    receive({}, socket);
    socket.drop();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(socket.isClosed).toBe(true);
    expect(FakeSocket.opened).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(listeners.onUpdate).not.toHaveBeenCalled();
    expect(listeners.onError).not.toHaveBeenCalled();
  });
});
