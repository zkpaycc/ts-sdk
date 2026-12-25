import { TransportError, ZkpayApiError } from '../errors.js';
import { sendRequest, type HttpAnswer } from '../http.js';
import type { ApiErrorBody } from './types.js';

export interface SdkLogger {
  warn(message: string, details?: Readonly<Record<string, string | number>>): void;
}

export interface ApiClientOptions {
  /** Ends without a slash. */
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly apiKey?: string | undefined;
  readonly fetch?: typeof globalThis.fetch | undefined;
  readonly logger?: SdkLogger | undefined;
}

export interface ApiRequest {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number>>;
  readonly body?: unknown;
  /** The API does the work once for each key. A POST without one is never sent again. */
  readonly idempotencyKey?: string;
}

export interface ApiClient {
  /** Returns the JSON of a successful answer. */
  request(request: ApiRequest): Promise<unknown>;
}

const MAX_ATTEMPTS = 3;
const FIRST_WAIT_MS = 250;
const LONGEST_WAIT_MS = 4_000;
const LONGEST_RETRY_AFTER_MS = 30_000;
const TOO_MANY_REQUESTS = 429;
const CONFLICT = 409;
const SERVER_ERROR = 500;

/** The API refused the request for now, or it still works on an earlier one with the same key. */
function isBusy({ status, details }: ZkpayApiError): boolean {
  return (
    status === TOO_MANY_REQUESTS ||
    status >= SERVER_ERROR ||
    (status === CONFLICT && details?.['reason'] === 'in_progress')
  );
}

/** Whether the request can still succeed, or did so without an answer. */
export function isTemporary(err: unknown): boolean {
  return err instanceof TransportError || (err instanceof ZkpayApiError && isBusy(err));
}

function readRetryAfter(headers: Headers): number | undefined {
  const value = headers.get('retry-after')?.trim();
  if (!value) return undefined;
  const wait = /^[0-9]+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isNaN(wait) ? undefined : Math.min(Math.max(wait, 0), LONGEST_RETRY_AFTER_MS);
}

function backoff(attempt: number): number {
  const wait = Math.min(FIRST_WAIT_MS * 2 ** (attempt - 1), LONGEST_WAIT_MS);
  return wait + Math.random() * (wait / 2);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

type Outcome =
  | { readonly body: unknown }
  | { readonly error: TransportError | ZkpayApiError; readonly retryAfter?: number | undefined };

function readError({ status, origin, body }: HttpAnswer): TransportError | ZkpayApiError {
  const error = (body as { readonly error?: Partial<ApiErrorBody> } | null | undefined)?.error;
  if (typeof error?.code !== 'string') {
    return new TransportError(`HTTP ${String(status)} from ${origin}`);
  }
  const { code, message = `HTTP ${String(status)}`, param, request_id: requestId, details } = error;
  return new ZkpayApiError({ status, code, message, param, requestId, details });
}

function readOutcome(answer: HttpAnswer): Outcome {
  const { status, origin, headers, body } = answer;
  if (status < 200 || status >= 300) {
    return { error: readError(answer), retryAfter: readRetryAfter(headers) };
  }
  return body === undefined
    ? { error: new TransportError(`The answer from ${origin} is not JSON`) }
    : { body };
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const { baseUrl, apiKey, logger } = options;
  const { origin } = new URL(baseUrl);

  function toHeaders({ body, idempotencyKey }: ApiRequest): Readonly<Record<string, string>> {
    return {
      accept: 'application/json',
      ...(apiKey === undefined ? {} : { authorization: `Bearer ${apiKey}` }),
      ...(idempotencyKey === undefined ? {} : { 'idempotency-key': idempotencyKey }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    };
  }

  function toUrl({ path, query = {} }: ApiRequest): string {
    const url = new URL(`${baseUrl}${path}`);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, String(value));
    return url.href;
  }

  async function sendOnce(request: ApiRequest): Promise<Outcome> {
    const { method, body } = request;
    const init = {
      method,
      headers: toHeaders(request),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    };
    try {
      return readOutcome(await sendRequest({ url: toUrl(request), origin }, init, options));
    } catch (error: unknown) {
      if (error instanceof TransportError) return { error };
      throw error;
    }
  }

  return {
    async request(request) {
      const { method, path, idempotencyKey } = request;
      const attempts = method === 'GET' || idempotencyKey !== undefined ? MAX_ATTEMPTS : 1;
      for (let attempt = 1; ; attempt += 1) {
        const outcome = await sendOnce(request);
        if (!('error' in outcome)) return outcome.body;
        const { error, retryAfter = backoff(attempt) } = outcome;
        if (attempt === attempts || !isTemporary(error)) throw error;
        logger?.warn('No usable answer from the zkpay API, trying again', { method, path, attempt });
        await sleep(retryAfter);
      }
    },
  };
}
