import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { json } from 'node:stream/consumers';

export interface JsonRpcCall {
  readonly method: string;
  readonly params: readonly unknown[];
}

export interface JsonRpcError {
  readonly code?: number;
  readonly message?: string;
  readonly data?: unknown;
}

export type JsonRpcReply =
  | { readonly result: unknown }
  | { readonly error: JsonRpcError; readonly status?: number }
  | { readonly status: number; readonly text?: string }
  | 'connection lost'
  | 'no answer';

export type AnswerCall = (call: JsonRpcCall) => JsonRpcReply | Promise<JsonRpcReply>;

export interface JsonRpcServer {
  readonly url: string;
  readonly calls: readonly JsonRpcCall[];
  close(): void;
}

function send(response: ServerResponse, reply: Exclude<JsonRpcReply, string>): void {
  if ('text' in reply || !('result' in reply || 'error' in reply)) {
    response.writeHead(reply.status).end('text' in reply ? reply.text : undefined);
    return;
  }
  const status = 'status' in reply ? reply.status : 200;
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, ...reply }));
}

/** A real HTTP server, so that tests also cover what `fetch` does with a broken answer. */
export async function startJsonRpcServer(answer: AnswerCall): Promise<JsonRpcServer> {
  const calls: JsonRpcCall[] = [];
  const server = createServer((request, response) => {
    void json(request).then(async (body) => {
      const { method, params } = body as JsonRpcCall;
      calls.push({ method, params });
      const reply = await answer({ method, params });
      if (reply === 'connection lost') request.socket.destroy();
      else if (reply !== 'no answer') send(response, reply);
    });
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    calls,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

export async function forwardTo(url: string, call: JsonRpcCall): Promise<JsonRpcReply> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...call }),
  });
  const { result, error } = (await response.json()) as {
    readonly result?: unknown;
    readonly error?: JsonRpcError;
  };
  return error === undefined ? { result } : { error };
}
