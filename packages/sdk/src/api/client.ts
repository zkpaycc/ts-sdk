import { ZkpayApiError } from '../errors.js';
import type { ApiErrorEnvelope } from './types.js';

export const DEFAULT_API_BASE_URL = 'https://api.zkpay.cc' as const;
export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_RETRIES = 3;

export interface SdkLogger {
  debug?(message: string, meta?: Readonly<Record<string, string | number | boolean>>): void;
  warn?(message: string, meta?: Readonly<Record<string, string | number | boolean>>): void;
}

export interface ApiTransportOptions {
  readonly baseUrl?: string;
  readonly apiKey?: string;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly fetch?: typeof globalThis.fetch;
  readonly logger?: SdkLogger;
  /** Override backoff delay calculation (useful for deterministic unit tests). */
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface RequestOptions {
  readonly method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | undefined>>;
  readonly body?: unknown;
  readonly idempotencyKey?: string;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (headerVal === null || headerVal.trim().length === 0) {
    return null;
  }
  const asSeconds = Number(headerVal.trim());
  if (Number.isFinite(asSeconds) && asSeconds >= 0) {
    return Math.min(Math.round(asSeconds * 1000), 30_000);
  }
  const asDate = Date.parse(headerVal);
  if (!Number.isNaN(asDate)) {
    return Math.min(Math.max(0, asDate - Date.now()), 30_000);
  }
  return null;
}

function computeBackoffMs(attempt: number, retryAfterMs: number | null): number {
  if (retryAfterMs !== null) {
    return retryAfterMs;
  }
  const base = Math.min(250 * 2 ** attempt, 4_000);
  const jitter = Math.floor(Math.random() * Math.max(50, base / 2));
  return base + jitter;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

/**
 * Silent-by-default HTTP JSON transport for `@zkpay/sdk` (`SDK-09`).
 * - Default `baseUrl`: `https://api.zkpay.cc`
 * - Default timeout: `10_000` ms
 * - Retries only `GET` and `POST` with `Idempotency-Key` on network error, `429`, or `5xx`
 * - Never logs payloads, keys, headers, or webhook bodies
 */
export class ApiTransport {
  readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly logger: SdkLogger | undefined;
  private readonly sleepFn: (ms: number) => Promise<void>;

  constructor(options: ApiTransportOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_API_BASE_URL).replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.fetchFn = options.fetch ?? globalThis.fetch;
    this.logger = options.logger;
    this.sleepFn = options.sleep ?? defaultSleep;
  }

  async request<T>(req: RequestOptions): Promise<T> {
    const url = new URL(`${this.baseUrl}${req.path}`);
    if (req.query !== undefined) {
      for (const [k, v] of Object.entries(req.query)) {
        if (v !== undefined) {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const canRetry =
      req.method === 'GET' || (req.method === 'POST' && req.idempotencyKey !== undefined);
    const maxAttempts = canRetry ? Math.max(1, this.maxRetries) : 1;

    const headers: Record<string, string> = {
      accept: 'application/json',
    };
    if (this.apiKey !== undefined) {
      headers['authorization'] = `Bearer ${this.apiKey}`;
    }
    if (req.idempotencyKey !== undefined) {
      headers['idempotency-key'] = req.idempotencyKey;
    }

    let encodedBody: string | undefined;
    if (req.body !== undefined) {
      headers['content-type'] = 'application/json';
      encodedBody = JSON.stringify(req.body);
    }

    let lastError: unknown;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, this.timeoutMs);

      try {
        const response = await this.fetchFn(url.toString(), {
          method: req.method,
          headers,
          ...(encodedBody !== undefined ? { body: encodedBody } : {}),
          signal: controller.signal,
        });

        if (response.ok) {
          return (await response.json()) as T;
        }

        const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
        if (canRetry && isRetryableStatus(response.status) && attempt + 1 < maxAttempts) {
          this.logger?.warn?.('zkpay API transient error; retrying', {
            method: req.method,
            path: req.path,
            status: response.status,
            attempt: attempt + 1,
          });
          await this.sleepFn(computeBackoffMs(attempt, retryAfterMs));
          continue;
        }

        throw await this.parseApiError(response);
      } catch (err) {
        if (err instanceof ZkpayApiError) {
          throw err;
        }
        lastError = err;
        if (canRetry && attempt + 1 < maxAttempts) {
          this.logger?.warn?.('zkpay API network error; retrying', {
            method: req.method,
            path: req.path,
            attempt: attempt + 1,
          });
          await this.sleepFn(computeBackoffMs(attempt, null));
          continue;
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }

    throw lastError instanceof Error ? lastError : new Error('zkpay API request failed');
  }

  private async parseApiError(response: Response): Promise<ZkpayApiError> {
    let envelope: ApiErrorEnvelope | undefined;
    try {
      envelope = (await response.json()) as ApiErrorEnvelope;
    } catch {
      envelope = undefined;
    }

    const errObj = envelope?.error;
    const code =
      typeof errObj?.code === 'string' && errObj.code.length > 0
        ? errObj.code
        : `http_${String(response.status)}`;
    const message =
      typeof errObj?.message === 'string' && errObj.message.length > 0
        ? errObj.message
        : `zkpay API request failed with HTTP ${String(response.status)}`;

    return new ZkpayApiError({
      status: response.status,
      code,
      message,
      ...(errObj?.param !== undefined ? { param: errObj.param } : {}),
      ...(errObj?.request_id !== undefined ? { requestId: errObj.request_id } : {}),
      ...(errObj?.details !== undefined ? { details: errObj.details } : {}),
    });
  }
}
