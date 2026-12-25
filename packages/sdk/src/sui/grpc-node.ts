import { SimulationError } from '@mysten/sui/client';
import {
  GrpcStatusCode,
  RpcError as GrpcError,
  SuiGrpcClient,
  type SuiGrpcClientOptions,
} from '@mysten/sui/grpc';
import { parseRpcEndpoint } from '@zkpay/core/adapter-internal';
import { RpcError, TransportError } from '../errors.js';

export interface SuiGrpcNode {
  readonly origin: string;
  /** Throws `RpcError` when the node refuses what it is asked, and `TransportError` without an answer. */
  readonly call: <T>(ask: (client: SuiGrpcClient) => PromiseLike<T>) => Promise<T>;
}

export interface SuiGrpcNodeOptions {
  readonly network: SuiGrpcClientOptions['network'];
  readonly timeoutMs: number;
}

/** A node answers with these about the request itself. Every other code is about the node. */
const REFUSALS: Partial<Record<string, GrpcStatusCode>> = {
  INVALID_ARGUMENT: GrpcStatusCode.INVALID_ARGUMENT,
  NOT_FOUND: GrpcStatusCode.NOT_FOUND,
};

/** The client would take the HTTP 404 of a gateway for a node that does not know an object. */
function createNodeFetch(timeoutMs: number): typeof fetch {
  return async (input, init) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    const response = await fetch(input, { ...init, signal });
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
  { network, timeoutMs }: SuiGrpcNodeOptions,
): SuiGrpcNode {
  const { url, origin } = parseRpcEndpoint(baseUrl);
  const client = new SuiGrpcClient({ baseUrl: url, network, fetch: createNodeFetch(timeoutMs) });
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
