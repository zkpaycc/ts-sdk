import { decodeId } from '@zkpay/core';
import { DEFAULT_ENDPOINTS } from '@zkpay/registry';
import {
  isDetectedInFull,
  isPaid,
  parsePayment,
  type PayerPayment,
  type PaymentTransfer,
} from '@zkpay/sdk';
import { keepSocketOpen } from './live-socket.js';
import { requestPayment } from './payment-request.js';
import { keepReading, type FailedRead } from './polling.js';

export interface WatchZkpayPaymentOptions {
  readonly paymentId: string;
  readonly apiBaseUrl?: string | undefined;
  readonly realtimeBaseUrl?: string | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly fetchFn?: typeof globalThis.fetch | undefined;
  readonly WebSocketCtor?: typeof WebSocket | undefined;
  readonly onUpdate?: ((payment: PayerPayment) => void) | undefined;
  readonly onSeen?: ((payment: PayerPayment) => void) | undefined;
  readonly onPaid?: ((payment: PayerPayment) => void) | undefined;
  readonly onTransfer?: ((transfer: PaymentTransfer, payment: PayerPayment) => void) | undefined;
  /** Gets every answer that failed or that doesn't fit the payment id. The watcher goes on. */
  readonly onError?: ((error: unknown) => void) | undefined;
}

type Callbacks = Pick<WatchZkpayPaymentOptions, 'onUpdate' | 'onSeen' | 'onPaid' | 'onTransfer'>;

const DEFAULT_POLL_MS = 5_000;

/** Browsers refuse a `fetch` that is called as a method of another object. */
const callFetch: typeof globalThis.fetch = (url, init) => globalThis.fetch(url, init);

function toPaymentUrl(baseUrl: string, paymentId: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/v2/payments/${encodeURIComponent(paymentId)}`;
}

function toSocketUrl(baseUrl: string, paymentId: string): string {
  return `${toPaymentUrl(baseUrl, paymentId).replace(/^http/i, 'ws')}/ws`;
}

function paymentIn(message: string): unknown {
  try {
    return (JSON.parse(message) as { readonly payment?: unknown } | null)?.payment;
  } catch {
    return undefined;
  }
}

function createReporter(
  { onUpdate, onSeen, onPaid, onTransfer }: Callbacks,
  stopped: AbortSignal,
) {
  const reportedTransfers = new Set<string>();
  let lastSequence = -1;
  let hasReportedSeen = false;
  let hasReportedPaid = false;

  function reportTransfer(transfer: PaymentTransfer, payment: PayerPayment): void {
    const key = [transfer.network, transfer.tx_hash, transfer.source, transfer.status].join(' ');
    if (stopped.aborted || reportedTransfers.has(key)) return;
    reportedTransfers.add(key);
    onTransfer?.(transfer, payment);
  }

  return (payment: PayerPayment): void => {
    if (payment.sequence <= lastSequence) return;
    lastSequence = payment.sequence;
    onUpdate?.(payment);
    for (const transfer of payment.transfers) reportTransfer(transfer, payment);
    const isSeen = payment.status === 'seen' || isDetectedInFull(payment);
    if (isSeen && !hasReportedSeen && !stopped.aborted) {
      hasReportedSeen = true;
      onSeen?.(payment);
    }
    if (isPaid(payment) && !hasReportedPaid && !stopped.aborted) {
      hasReportedPaid = true;
      onPaid?.(payment);
    }
  };
}

export function watchZkpayPayment(options: WatchZkpayPaymentOptions): () => void {
  const paymentId = options.paymentId.trim().toLowerCase();
  decodeId(paymentId);
  const apiBaseUrl = options.apiBaseUrl ?? DEFAULT_ENDPOINTS.api;
  const realtimeBaseUrl = options.realtimeBaseUrl ?? DEFAULT_ENDPOINTS.realtime;
  const stopping = new AbortController();
  const { signal } = stopping;
  const report = createReporter(options, signal);

  function parseAnswer(answer: unknown): PayerPayment | undefined {
    try {
      return parsePayment(paymentId, answer);
    } catch (error: unknown) {
      options.onError?.(error);
      return undefined;
    }
  }

  async function read(): Promise<FailedRead | undefined> {
    const answer = await requestPayment({
      url: toPaymentUrl(apiBaseUrl, paymentId),
      apiBaseUrl,
      fetchFn: options.fetchFn ?? callFetch,
      signal,
    });
    if (signal.aborted) return undefined;
    if ('error' in answer) {
      options.onError?.(answer.error);
      return answer;
    }
    const payment = parseAnswer(answer.body);
    if (payment === undefined) return { retryAfterMs: 0 };
    report(payment);
    return undefined;
  }

  const polling = keepReading({
    intervalMs: options.pollIntervalMs ?? DEFAULT_POLL_MS,
    read,
    signal,
  });
  keepSocketOpen({
    url: toSocketUrl(realtimeBaseUrl, paymentId),
    WebSocketCtor: options.WebSocketCtor ?? globalThis.WebSocket,
    onOpen: polling.rest,
    onMessage: (data) => {
      const news = paymentIn(data);
      const payment = news === undefined ? undefined : parseAnswer(news);
      if (payment !== undefined) report(payment);
    },
    onClose: polling.resume,
    signal,
  });

  return () => {
    stopping.abort();
  };
}
