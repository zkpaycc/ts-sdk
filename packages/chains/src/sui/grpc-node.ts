import { SimulationError } from '@mysten/sui/client';
import {
  GrpcStatusCode,
  RpcError as GrpcError,
  SuiGrpcClient,
  type SuiGrpcClientOptions,
} from '@mysten/sui/grpc';
import { RpcError, TransportError } from '@zkpay/core';
import { parseRpcEndpoint } from '@zkpay/core/adapter-internal';

export interface SuiGrpcNode {
  readonly origin: string;
  readonly call: <T>(ask: (client: SuiGrpcClient) => PromiseLike<T>) => Promise<T>;
}

export interface SuiGrpcNodeOptions {
  readonly network: SuiGrpcClientOptions['network'];
  readonly timeoutMs: number;
  readonly fetch?: typeof globalThis.fetch;
}

/** A node answers with these about the request itself. Every other code is about the node. */
const REFUSALS: Partial<Record<string, GrpcStatusCode>> = {
  INVALID_ARGUMENT: GrpcStatusCode.INVALID_ARGUMENT,
  NOT_FOUND: GrpcStatusCode.NOT_FOUND,
};

/** Browsers and Workers refuse a `fetch` that is called as a method of another object. */
const callFetch: typeof globalThis.fetch = (input, init) => globalThis.fetch(input, init);

/** The client would take the HTTP 404 of a gateway for a node that does not know an object. */
function createNodeFetch(timeoutMs: number, send: typeof globalThis.fetch = callFetch): typeof fetch {
  return async (input, init) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    const response = await send(input, { ...init, signal });
    if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
    return response;
  };
}

function toSdkError(origin: string, err: unknown): unknown {
  const answer = err instanceof SimulationError ? err.cause : err;
  if (!(answer instanceof GrpcError)) return err;
  const { code, message } = answer;
  const refusal = REFUSALS[code];
  return refusal === undefined
    ? new TransportError(`No answer from ${origin}: ${message || code}`, { cause: err })
    : new RpcError(origin, { code: refusal, message: message || code });
}

export function createSuiGrpcNode(
  baseUrl: string,
  { network, timeoutMs, fetch: customFetch }: SuiGrpcNodeOptions,
): SuiGrpcNode {
  const { url, origin } = parseRpcEndpoint(baseUrl);
  const client = new SuiGrpcClient({
    baseUrl: url,
    network,
    fetch: createNodeFetch(timeoutMs, customFetch),
  });
  return {
    origin,
    call: async (ask) => {
      try {
        return await ask(client);
      } catch (err: unknown) {
        throw toSdkError(origin, err);
      }
    },
  };
}
