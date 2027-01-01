import type { RpcEndpoint } from '@zkpay/core/adapter-internal';
import { TransportError } from './errors.js';
import { parseJson } from './json.js';

export interface HttpOptions {
  readonly timeoutMs: number;
  readonly fetch?: typeof globalThis.fetch | undefined;
}

export interface HttpAnswer {
  readonly origin: string;
  readonly status: number;
  readonly headers: Headers;
  readonly body: unknown;
}

/** Browsers and Workers refuse a `fetch` that is called as a method of another object. */
const callFetch: typeof globalThis.fetch = (url, init) => globalThis.fetch(url, init);

/** Node only says "fetch failed" and keeps the reason in the cause. */
function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const { code } = (error.cause ?? {}) as { readonly code?: unknown };
  return typeof code === 'string' ? `${error.message} (${code})` : error.message;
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
    throw new TransportError(`No answer from ${origin}: ${describeFailure(cause)}`, { cause });
  }
}
