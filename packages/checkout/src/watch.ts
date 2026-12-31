import { decodeId } from '@zkpay/core';
import { DEFAULT_ENDPOINTS } from '@zkpay/registry';
import {
  TransportError,
  isDetectedInFull,
  isPaid,
  parsePayment,
  type PayerPayment,
  type PaymentTransfer,
} from '@zkpay/sdk';
import { keepSocketOpen } from './live-socket.js';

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
const READ_TIMEOUT_MS = 12_000;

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
  isStopped: () => boolean,
) {
  const reportedTransfers = new Set<string>();
  let lastSequence = -1;
  let hasReportedSeen = false;
  let hasReportedPaid = false;

  function reportTransfer(transfer: PaymentTransfer, payment: PayerPayment): void {
    const key = [transfer.network, transfer.tx_hash, transfer.source, transfer.status].join(' ');
    if (isStopped() || reportedTransfers.has(key)) return;
    reportedTransfers.add(key);
    onTransfer?.(transfer, payment);
  }

  return (payment: PayerPayment): void => {
    if (payment.sequence <= lastSequence) return;
    lastSequence = payment.sequence;
    onUpdate?.(payment);
    for (const transfer of payment.transfers) reportTransfer(transfer, payment);
    const isSeen = payment.status === 'seen' || isDetectedInFull(payment);
    if (isSeen && !hasReportedSeen && !isStopped()) {
      hasReportedSeen = true;
      onSeen?.(payment);
    }
    if (isPaid(payment) && !hasReportedPaid && !isStopped()) {
      hasReportedPaid = true;
      onPaid?.(payment);
    }
  };
}

export function watchZkpayPayment({
  apiBaseUrl = DEFAULT_ENDPOINTS.api,
  realtimeBaseUrl = DEFAULT_ENDPOINTS.realtime,
  pollIntervalMs = DEFAULT_POLL_MS,
  fetchFn = (url, init) => globalThis.fetch(url, init),
  WebSocketCtor = globalThis.WebSocket,
  onError,
  ...options
}: WatchZkpayPaymentOptions): () => void {
  const paymentId = options.paymentId.trim().toLowerCase();
  decodeId(paymentId);
  const url = toPaymentUrl(apiBaseUrl, paymentId);
  let isStopped = false;
  let reading: Promise<void> | undefined;
  let connection: symbol | undefined;
  let connectionOfLastRead: symbol | undefined;
  const report = createReporter(options, () => isStopped);

  function parseAnswer(answer: unknown): PayerPayment | undefined {
    try {
      return parsePayment(paymentId, answer);
    } catch (error: unknown) {
      onError?.(error);
      return undefined;
    }
  }

  async function ask(): Promise<unknown> {
    const response = await fetchFn(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    if (response.ok) return await response.json();
    throw new TransportError(`HTTP ${String(response.status)} from ${apiBaseUrl}`);
  }

  async function read(): Promise<void> {
    const during = connection;
    let answer: unknown;
    try {
      answer = await ask();
    } catch (error: unknown) {
      if (!isStopped) onError?.(error);
      return;
    }
    if (isStopped) return;
    const payment = parseAnswer(answer);
    if (payment === undefined) return;
    connectionOfLastRead = during;
    report(payment);
  }

  function readUnlessReading(): void {
    if (isStopped) return;
    reading ??= read().finally(() => {
      reading = undefined;
    });
  }

  /** The socket only tells what is new, so whatever changed before it opened has to be read. */
  function readUnlessLive(): void {
    if (connection === undefined || connection !== connectionOfLastRead) readUnlessReading();
  }

  const closeSocket = keepSocketOpen({
    url: toSocketUrl(realtimeBaseUrl, paymentId),
    WebSocketCtor,
    onOpen: () => {
      connection = Symbol('connection');
      if (reading === undefined) readUnlessReading();
      else void reading.finally(readUnlessReading);
    },
    onMessage: (data) => {
      const news = paymentIn(data);
      const payment = news === undefined ? undefined : parseAnswer(news);
      if (payment !== undefined) report(payment);
    },
    onClose: () => {
      connection = undefined;
    },
  });
  const polling = setInterval(readUnlessLive, pollIntervalMs);
  readUnlessReading();

  return () => {
    isStopped = true;
    clearInterval(polling);
    closeSocket();
  };
}
