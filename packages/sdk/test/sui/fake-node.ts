import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buffer } from 'node:stream/consumers';
import { FakeSuiChain } from './fake-chain.js';
import { HttpFailure, answerGraphql, answerHistory, type GraphqlRequest } from './fake-graphql.js';
import { answerGrpc } from './fake-grpc.js';

export type FakeReply =
  | { readonly status: number }
  | { readonly body: Buffer | string }
  | 'connection lost'
  | 'no answer';

export interface FakeRequest {
  /** `graphql`, `history`, or the name of the gRPC method. */
  readonly method: string;
  readonly body: Buffer;
}

/** One HTTP server that is a GraphQL endpoint, a gRPC full node and a GraphQL archive. */
export class FakeSuiNode {
  readonly requests: FakeRequest[] = [];
  /** Kept by the archive, by digest. */
  readonly history = new Map<string, Uint8Array>();
  /** Replies in place of the node. `undefined` leaves the request to it. */
  intercept: ((request: FakeRequest) => FakeReply | undefined) | undefined;
  readonly chain: FakeSuiChain;
  private readonly server: Server;

  private constructor(chain: FakeSuiChain, server: Server) {
    this.chain = chain;
    this.server = server;
  }

  static async start(): Promise<FakeSuiNode> {
    const server = createServer();
    const node = new FakeSuiNode(await FakeSuiChain.create(), server);
    server.on('request', (request, response) => {
      void buffer(request).then(async (body) => {
        const asked = { method: request.url?.split('/').at(-1) ?? '', body };
        node.requests.push(asked);
        const reply = node.intercept?.(asked) ?? (await node.answer(asked));
        if (reply === 'no answer') return;
        if (reply === 'connection lost') {
          request.socket.destroy();
          return;
        }
        const status = 'status' in reply ? reply.status : 200;
        const contentType = request.headers['content-type'] ?? '';
        response.writeHead(status, { 'content-type': contentType });
        response.end('body' in reply ? reply.body : undefined);
      });
    });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    return node;
  }

  /** The gRPC endpoint. */
  get url(): string {
    return `http://127.0.0.1:${String((this.server.address() as AddressInfo).port)}`;
  }

  get graphqlUrl(): string {
    return `${this.url}/graphql`;
  }

  get historyUrl(): string {
    return `${this.url}/history`;
  }

  countRequests(method: string): number {
    return this.requests.filter((request) => request.method === method).length;
  }

  close(): void {
    this.server.closeAllConnections();
    this.server.close();
  }

  private async answer({ method, body }: FakeRequest): Promise<FakeReply> {
    const parse = (): GraphqlRequest => JSON.parse(body.toString()) as GraphqlRequest;
    try {
      if (method === 'graphql') {
        return { body: JSON.stringify(await answerGraphql(this.chain, parse())) };
      }
      if (method === 'history') {
        return { body: JSON.stringify(await answerHistory(this.history, parse())) };
      }
      return { body: answerGrpc(this.chain, method, body) };
    } catch (error: unknown) {
      if (error instanceof HttpFailure) return { status: error.status };
      throw error;
    }
  }
}
