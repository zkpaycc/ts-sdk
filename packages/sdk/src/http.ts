import type { RpcEndpoint } from '@zkpay/core/adapter-internal';
import { TransportError } from './errors.js';

export interface HttpOptions {
  readonly timeoutMs: number;
  readonly fetch?: typeof globalThis.fetch | undefined;
}

export interface HttpAnswer {
  readonly origin: string;
  readonly status: number;
  readonly headers: Headers;
  /** `undefined` when the body is not JSON. */
  readonly body: unknown;
}

/** Browsers and Workers refuse a `fetch` that is called as a method of another object. */
const callFetch: typeof globalThis.fetch = (url, init) => globalThis.fetch(url, init);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The error names only the origin of the URL, because the rest can hold an API key. */
export async function sendRequest(
  { url, origin }: RpcEndpoint,
  request: RequestInit,
  { timeoutMs, fetch: send = callFetch }: HttpOptions,
): Promise<HttpAnswer> {
  try {
    const response = await send(url, { ...request, signal: AbortSignal.timeout(timeoutMs) });
    const { status, headers } = response;
    return { origin, status, headers, body: parseJson(await response.text()) };
  } catch (cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new TransportError(`No answer from ${origin}: ${reason}`, { cause });
  }
}
