import { parseRpcEndpoint, type RpcEndpoint } from '@zkpay/core/adapter-internal';
import { RpcError, TransportError, WrongNetworkError } from './errors.js';
import { sendRequest, type HttpAnswer } from './http.js';

export interface RpcClientOptions {
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
}

type ReadAnswer<T> = (answer: HttpAnswer) => T;

/** Every endpoint has to name this network before its first answer counts. */
export interface NetworkCheck {
  readonly expected: string;
  readonly request: unknown;
  readonly readNetwork: ReadAnswer<string>;
}

export interface HttpClient {
  /**
   * Posts JSON to each endpoint in turn and returns the first answer that `readAnswer` accepts.
   * When every endpoint fails, throws the error of the last one.
   */
  postJson<T>(body: unknown, readAnswer: ReadAnswer<T>): Promise<T>;
}

/** An EIP-1193 provider has the same shape, so viem takes this as a `custom` transport. */
export interface JsonRpcClient {
  readonly request: (call: {
    readonly method: string;
    readonly params?: unknown;
  }) => Promise<unknown>;
}

export interface JsonRpcClientOptions extends RpcClientOptions {
  readonly network?:
    | {
        readonly expected: string;
        readonly method: string;
        readonly toNetwork: (result: unknown) => string;
      }
    | undefined;
}

interface JsonRpcBody {
  readonly result?: unknown;
  readonly error?: {
    readonly code?: number;
    readonly message?: string;
    readonly data?: unknown;
  } | null;
}

const DEFAULT_TIMEOUT_MS = 12_000;
const SERVER_ERROR = 500;

export function createHttpClient(
  urls: string | readonly string[],
  options: RpcClientOptions & { readonly network?: NetworkCheck | undefined } = {},
): HttpClient {
  const endpoints = (typeof urls === 'string' ? [urls] : urls).map(parseRpcEndpoint);
  if (endpoints.length === 0) {
    throw new RangeError('At least one RPC endpoint URL is required');
  }
  const { timeoutMs = DEFAULT_TIMEOUT_MS, network } = options;
  const networkChecks = new Map<string, Promise<void>>();

  function post(endpoint: RpcEndpoint, body: unknown): Promise<HttpAnswer> {
    const headers = { 'content-type': 'application/json' };
    return sendRequest(
      endpoint,
      { method: 'POST', headers, body: JSON.stringify(body) },
      { timeoutMs, fetch: options.fetch },
    );
  }

  async function checkNetwork(endpoint: RpcEndpoint, check: NetworkCheck): Promise<void> {
    const actual = check.readNetwork(await post(endpoint, check.request));
    if (actual !== check.expected) {
      throw new WrongNetworkError(endpoint.origin, check.expected, actual);
    }
  }

  function requireNetwork(endpoint: RpcEndpoint): Promise<void> {
    if (network === undefined) return Promise.resolve();
    const known = networkChecks.get(endpoint.url);
    if (known !== undefined) return known;
    const check = checkNetwork(endpoint, network);
    networkChecks.set(endpoint.url, check);
    check.catch(() => networkChecks.delete(endpoint.url));
    return check;
  }

  return {
    async postJson(body, readAnswer) {
      let lastError: unknown;
      for (const endpoint of endpoints) {
        try {
          await requireNetwork(endpoint);
          return readAnswer(await post(endpoint, body));
        } catch (err: unknown) {
          lastError = err;
        }
      }
      throw lastError instanceof Error ? lastError : new Error(String(lastError));
    },
  };
}

function readJsonRpcResult({ origin, status, body }: HttpAnswer): unknown {
  const { result, error } = (body ?? {}) as JsonRpcBody;
  if (error !== undefined && error !== null && status < SERVER_ERROR) {
    throw new RpcError(origin, error);
  }
  if (status !== 200) throw new TransportError(`HTTP ${String(status)} from ${origin}`);
  if (result === undefined) throw new TransportError(`No JSON-RPC result from ${origin}`);
  return result;
}

export function createJsonRpcClient(
  urls: string | readonly string[],
  { network, ...options }: JsonRpcClientOptions = {},
): JsonRpcClient {
  const toBody = (method: string, params: unknown = []) => ({ jsonrpc: '2.0', id: 1, method, params });
  const http = createHttpClient(urls, {
    ...options,
    network: network && {
      expected: network.expected,
      request: toBody(network.method),
      readNetwork: (answer) => network.toNetwork(readJsonRpcResult(answer)),
    },
  });
  return {
    request: ({ method, params }) => http.postJson(toBody(method, params), readJsonRpcResult),
  };
}
