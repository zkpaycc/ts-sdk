import { once } from 'node:events';
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import type { Payment } from '../../src/index.js';
import { renderPayment } from './render-payment.js';

export interface ApiRequest {
  readonly method: string;
  /** With its query. */
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: unknown;
  readonly receivedAt: number;
}

export type ApiReply =
  | {
      readonly status?: number;
      readonly headers?: Readonly<Record<string, string>>;
      readonly body: string | object | null;
    }
  | 'connection lost'
  | 'no answer';

interface Registration {
  readonly id: string;
  readonly deposit_address: string;
  readonly metadata?: Readonly<Record<string, string>>;
}

export function refusal(
  status: number,
  code: string,
  details: Readonly<Record<string, unknown>> = {},
): { readonly status: number; readonly body: object } {
  const message = `Refused with ${code}`;
  return { status, body: { error: { code, message, request_id: 'req_1', ...details } } };
}

/** The payments part of the zkpay API as a real HTTP server. */
export class FakeApi {
  readonly requests: ApiRequest[] = [];
  /** By id, in the order they were created. */
  readonly payments = new Map<string, Payment>();
  /** Replies in place of the API. `undefined` leaves the request to it. */
  intercept: ((request: ApiRequest) => ApiReply | undefined) | undefined;
  /** Changes every payment on its way out. */
  tamper: (payment: Payment) => unknown = (payment) => payment;
  private readonly server: Server;

  private constructor(server: Server) {
    this.server = server;
  }

  static async start(): Promise<FakeApi> {
    const server = createServer();
    const api = new FakeApi(server);
    server.on('request', (request, response) => void api.handle(request, response));
    await once(server.listen(0, '127.0.0.1'), 'listening');
    return api;
  }

  get url(): string {
    return `http://127.0.0.1:${String((this.server.address() as AddressInfo).port)}`;
  }

  close(): void {
    this.server.closeAllConnections();
    this.server.close();
  }

  private async handle(message: IncomingMessage, response: ServerResponse): Promise<void> {
    const content = await text(message);
    const { method = '', url: path = '', headers } = message;
    const body: unknown = content === '' ? undefined : JSON.parse(content);
    const request = { method, path, headers, body, receivedAt: performance.now() };
    this.requests.push(request);
    const reply = this.intercept?.(request) ?? this.answer(request);
    if (reply === 'no answer') return;
    if (reply === 'connection lost') {
      message.socket.destroy();
      return;
    }
    response.writeHead(reply.status ?? 200, { 'content-type': 'application/json', ...reply.headers });
    response.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body));
  }

  private answer({ method, path, body }: ApiRequest): ApiReply {
    const { pathname, searchParams } = new URL(path, this.url);
    if (method === 'POST') return this.register(body as Registration);
    if (pathname === '/v2/payments') return this.list(searchParams);
    return this.find(pathname.split('/').at(-1) ?? '');
  }

  private register({ id, deposit_address: address, metadata = {} }: Registration): ApiReply {
    const payment = this.payments.get(id) ?? renderPayment(id, address, { metadata });
    this.payments.set(id, payment);
    return { status: 201, body: this.tamper(payment) as object };
  }

  private find(key: string): ApiReply {
    const asked = key.toLowerCase();
    const found = [...this.payments.values()].find(({ id, digest }) => asked === id || asked === digest);
    return found === undefined
      ? refusal(404, 'not_found')
      : { body: this.tamper(found) as object };
  }

  private list(query: URLSearchParams): ApiReply {
    const start = Number(query.get('cursor') ?? 0);
    const end = start + Number(query.get('limit') ?? 50);
    const data = [...this.payments.values()].slice(start, end).map((payment) => this.tamper(payment));
    return { body: { data, next_cursor: end < this.payments.size ? String(end) : null } };
  }
}
