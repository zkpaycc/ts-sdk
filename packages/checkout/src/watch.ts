import { DEFAULT_ENDPOINTS } from '@zkpay/registry';
import { isDetectedInFull, isPaid, type Payment, type PaymentTransfer } from '@zkpay/sdk';

export interface WatchZkpayPaymentOptions {
  readonly paymentId: string;
  readonly apiBaseUrl?: string | undefined;
  readonly realtimeBaseUrl?: string | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly fetchFn?: typeof globalThis.fetch | undefined;
  readonly WebSocketCtor?: typeof WebSocket | undefined;
  readonly onUpdate?: ((payment: Payment) => void) | undefined;
  readonly onSeen?: ((payment: Payment) => void) | undefined;
  readonly onPaid?: ((payment: Payment) => void) | undefined;
  readonly onTransfer?: ((transfer: PaymentTransfer, payment: Payment) => void) | undefined;
  readonly onError?: ((error: unknown) => void) | undefined;
}

const DEFAULT_API_BASE_URL = DEFAULT_ENDPOINTS.api;
const DEFAULT_REALTIME_BASE_URL = DEFAULT_ENDPOINTS.realtime;
const DEFAULT_POLL_MS = 5_000;
const PING_MS = 25_000;

function toWebSocketUrl(baseUrl: string, paymentId: string): string {
  const normalized = baseUrl.replace(/\/+$/, '').replace(/^http/i, 'ws');
  return `${normalized}/v2/payments/${encodeURIComponent(paymentId)}/ws`;
}

function isPaymentObject(value: unknown): value is Payment {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Partial<Payment>).id === 'string' &&
    typeof (value as Partial<Payment>).sequence === 'number'
  );
}

export function watchZkpayPayment(options: WatchZkpayPaymentOptions): () => void {
  const paymentId = options.paymentId.trim().toLowerCase();
  const apiBaseUrl = (options.apiBaseUrl ?? DEFAULT_API_BASE_URL).replace(/\/+$/, '');
  const realtimeBaseUrl = options.realtimeBaseUrl ?? DEFAULT_REALTIME_BASE_URL;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_MS;
  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
  const WebSocketCtor = options.WebSocketCtor ?? globalThis.WebSocket;

  let stopped = false;
  let lastSequence = -1;
  let firedSeen = false;
  let firedPaid = false;
  let socket: WebSocket | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let pingTimer: ReturnType<typeof setInterval> | undefined;
  let controller: AbortController | undefined;
  const seenTransfers = new Set<string>();

  const applyPayment = (candidate: Payment): void => {
    if (stopped || candidate.sequence < lastSequence) return;
    if (candidate.sequence === lastSequence && lastSequence >= 0) return;
    lastSequence = candidate.sequence;
    options.onUpdate?.(candidate);

    for (const transfer of candidate.transfers) {
      const key = `${transfer.tx_hash.toLowerCase()}:${transfer.source}:${transfer.status}`;
      if (seenTransfers.has(key)) continue;
      seenTransfers.add(key);
      options.onTransfer?.(transfer, candidate);
    }

    if (!firedSeen && (isDetectedInFull(candidate) || candidate.status === 'seen')) {
      firedSeen = true;
      options.onSeen?.(candidate);
    }
    if (!firedPaid && isPaid(candidate)) {
      firedPaid = true;
      options.onPaid?.(candidate);
    }
  };

  const fetchOnce = async (): Promise<void> => {
    if (stopped) return;
    controller?.abort();
    const current = new AbortController();
    controller = current;
    try {
      const response = await fetchFn(`${apiBaseUrl}/v2/payments/${encodeURIComponent(paymentId)}`, {
        headers: { accept: 'application/json' },
        signal: current.signal,
      });
      if (!response.ok) return;
      const body: unknown = await response.json();
      if (isPaymentObject(body)) applyPayment(body);
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      options.onError?.(error);
    }
  };

  const startPolling = (): void => {
    if (stopped || pollTimer !== undefined) return;
    pollTimer = setInterval(() => {
      void fetchOnce();
    }, pollIntervalMs);
  };

  const stopPolling = (): void => {
    if (pollTimer !== undefined) {
      clearInterval(pollTimer);
      pollTimer = undefined;
    }
  };

  void fetchOnce();

  if (typeof WebSocketCtor === 'function') {
    try {
      const ws = new WebSocketCtor(toWebSocketUrl(realtimeBaseUrl, paymentId));
      socket = ws;
      ws.addEventListener('open', () => {
        stopPolling();
        pingTimer = setInterval(() => {
          if (ws.readyState === 1) ws.send('ping');
        }, PING_MS);
      });
      ws.addEventListener('message', (event) => {
        if (typeof event.data !== 'string' || event.data === 'pong') return;
        try {
          const parsed = JSON.parse(event.data) as { readonly payment?: unknown };
          if (isPaymentObject(parsed.payment)) applyPayment(parsed.payment);
          else if (isPaymentObject(parsed)) applyPayment(parsed);
        } catch {
          return;
        }
      });
      ws.addEventListener('error', () => {
        startPolling();
      });
      ws.addEventListener('close', () => {
        if (pingTimer !== undefined) {
          clearInterval(pingTimer);
          pingTimer = undefined;
        }
        startPolling();
      });
    } catch {
      startPolling();
    }
  } else {
    startPolling();
  }

  return () => {
    stopped = true;
    controller?.abort();
    stopPolling();
    if (pingTimer !== undefined) {
      clearInterval(pingTimer);
      pingTimer = undefined;
    }
    if (socket !== undefined) {
      socket.close();
      socket = undefined;
    }
  };
}
