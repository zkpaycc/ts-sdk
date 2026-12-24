import { parseRpcEndpoint } from '@zkpay/core/adapter-internal';

export interface RpcClientOptions {
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
}

export interface HttpClient {
  /**
   * Posts JSON to each endpoint in turn and returns the first answer that `readAnswer` accepts.
   * When every endpoint fails, throws the error of the last one.
   */
  postJson<T>(body: unknown, readAnswer: (answer: unknown, origin: string) => T): Promise<T>;
}

export interface JsonRpcClient {
  call(method: string, params: readonly unknown[]): Promise<unknown>;
}

interface JsonRpcAnswer {
  readonly result?: unknown;
  readonly error?: { readonly code?: number; readonly message?: string } | null;
}

const DEFAULT_TIMEOUT_MS = 12_000;

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

/** Errors name only the origin of an endpoint, because its path or query can hold an API key. */
export function createHttpClient(
  urls: string | readonly string[],
  options: RpcClientOptions = {},
): HttpClient {
  const endpoints = (typeof urls === 'string' ? [urls] : urls).map(parseRpcEndpoint);
  if (endpoints.length === 0) {
    throw new RangeError('At least one RPC endpoint URL is required');
  }
  const send: typeof globalThis.fetch = options.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function post(url: string, origin: string, body: string): Promise<unknown> {
    const response = await send(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    }).catch((cause: unknown) => {
      throw new Error(`No answer from ${origin}: ${toError(cause).message}`, { cause });
    });
    if (!response.ok) {
      throw new Error(`HTTP ${String(response.status)} from ${origin}`);
    }
    return await response.json();
  }

  return {
    async postJson(body, readAnswer) {
      const encoded = JSON.stringify(body);
      let lastError: unknown;
      for (const { url, origin } of endpoints) {
        try {
          return readAnswer(await post(url, origin, encoded), origin);
        } catch (err: unknown) {
          lastError = err;
        }
      }
      throw toError(lastError);
    },
  };
}

function readJsonRpcResult(answer: unknown, origin: string): unknown {
  const { result, error } = answer as JsonRpcAnswer;
  if (error !== undefined && error !== null) {
    throw new Error(
      `JSON-RPC error ${String(error.code ?? '')} from ${origin}: ${error.message ?? 'unknown'}`,
    );
  }
  if (result === undefined) {
    throw new Error(`JSON-RPC response from ${origin} has no result`);
  }
  return result;
}

export function createJsonRpcClient(
  urls: string | readonly string[],
  options?: RpcClientOptions,
): JsonRpcClient {
  const http = createHttpClient(urls, options);
  return {
    call: (method, params) =>
      http.postJson({ jsonrpc: '2.0', id: 1, method, params }, readJsonRpcResult),
  };
}
