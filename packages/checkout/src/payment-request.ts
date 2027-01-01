import { TransportError } from '@zkpay/sdk';

const TIMEOUT_MS = 12_000;

export type PaymentAnswer =
  | { readonly body: unknown }
  | { readonly error: TransportError; readonly retryAfterMs: number };

interface PaymentRequest {
  readonly url: string;
  /** What the errors name, because the base URL can be a path on the server of the shop. */
  readonly apiBaseUrl: string;
  readonly fetchFn: typeof globalThis.fetch;
  readonly signal: AbortSignal;
}

function readRetryAfter({ headers }: Response): number {
  const seconds = Number(headers.get('retry-after'));
  return Number.isNaN(seconds) ? 0 : seconds * 1_000;
}

async function send({ url, apiBaseUrl, fetchFn, signal }: PaymentRequest): Promise<PaymentAnswer> {
  const response = await fetchFn(url, { headers: { accept: 'application/json' }, signal });
  if (response.ok) return { body: await response.json() };
  const error = new TransportError(`HTTP ${String(response.status)} from ${apiBaseUrl}`);
  return { error, retryAfterMs: readRetryAfter(response) };
}

function failWhenAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      reject(signal.reason as Error);
    });
  });
}

/** Ends in time also when a `fetchFn` of the page ignores the signal. */
export async function requestPayment(request: PaymentRequest): Promise<PaymentAnswer> {
  const ending = new AbortController();
  const deadline = setTimeout(() => {
    ending.abort(new DOMException('The API took too long', 'TimeoutError'));
  }, TIMEOUT_MS);
  const cancel = (): void => {
    ending.abort(request.signal.reason);
  };
  request.signal.addEventListener('abort', cancel);
  try {
    const { signal } = ending;
    return await Promise.race([send({ ...request, signal }), failWhenAborted(signal)]);
  } catch (cause: unknown) {
    const error = new TransportError(`No usable answer from ${request.apiBaseUrl}`, { cause });
    return { error, retryAfterMs: 0 };
  } finally {
    clearTimeout(deadline);
    request.signal.removeEventListener('abort', cancel);
  }
}
