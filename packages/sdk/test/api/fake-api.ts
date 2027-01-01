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
import { mintId } from '../../src/mint.js';
import { WALLETS } from '../merchant.js';
import { renderPayment } from './render-payment.js';

export interface ApiRequest {
  readonly method: string;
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
  readonly id?: string;
  readonly deposit_address?: string;
  readonly network?: string;
  readonly asset?: string;
  readonly amount?: string;
  readonly quote_expiry?: string;
  readonly metadata?: Readonly<Record<string, string>>;
  readonly kind?: string;
  readonly reference_id?: string;
  readonly reuse_channel?: boolean;
}

export function refusal(
  status: number,
  code: string,
  details: Readonly<Record<string, unknown>> = {},
): { readonly status: number; readonly body: object } {
  const message = `Refused with ${code}`;
  return { status, body: { error: { code, message, request_id: 'req_1', ...details } } };
}

function renderOwner(id: string, reference: string | null): NonNullable<Payment['owner']> {
  return {
    reference_id: reference,
    registered_via: 'api_key:zk_test_1',
    resolution: null,
    deliveries_url: `/v2/events?payment=${id}`,
  };
}

export class FakeApi {
  readonly requests: ApiRequest[] = [];
  readonly payments = new Map<string, Payment>();
  private readonly paymentsByKey = new Map<string, Payment>();
  intercept: ((request: ApiRequest) => ApiReply | undefined) | undefined;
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
    const reply = this.intercept?.(request) ?? (await this.answer(request));
    if (reply === 'no answer') return;
    if (reply === 'connection lost') {
      message.socket.destroy();
      return;
    }
    response.writeHead(reply.status ?? 200, { 'content-type': 'application/json', ...reply.headers });
    response.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body));
  }

  private async answer({ method, path, headers, body }: ApiRequest): Promise<ApiReply> {
    const { pathname, searchParams } = new URL(path, this.url);
    if (method === 'POST') {
      const key = headers['idempotency-key'] as string | undefined;
      const known = key === undefined ? undefined : this.paymentsByKey.get(key);
      const payment =
        known ?? (await this.register(body as Registration, headers.authorization !== undefined));
      if (key !== undefined) this.paymentsByKey.set(key, payment);
      return { status: known === undefined ? 201 : 200, body: this.tamper(payment) as object };
    }
    if (pathname === '/v2/payments') return this.list(searchParams);
    return this.find(pathname.split('/').at(-1) ?? '');
  }

  private findChannel(body: Registration): Payment | undefined {
    return [...this.payments.values()].find(
      ({ network, asset, kind, amount, quote_expiry: expiry, owner }) =>
        network === body.network &&
        asset === body.asset &&
        kind === 'per_customer' &&
        amount === null &&
        expiry === null &&
        owner?.reference_id === body.reference_id,
    );
  }

  private async register(body: Registration, hasAccount: boolean): Promise<Payment> {
    const channel = body.reuse_channel === true ? this.findChannel(body) : undefined;
    if (channel !== undefined) return channel;
    const { metadata = {}, kind, reference_id: reference = null } = body;
    let id = body.id;
    let address = body.deposit_address;
    if (id === undefined || address === undefined) {
      const network = body.network ?? 'eip155:84532';
      const destination = network.startsWith('solana:')
        ? WALLETS.solana
        : network.startsWith('sui:')
          ? WALLETS.sui
          : WALLETS.evm;
      const minted = await mintId(
        {
          network,
          asset: body.asset ?? 'USDC',
          ...(body.amount === undefined ? {} : { amount: body.amount }),
          ...(body.quote_expiry === undefined
            ? {}
            : { quoteExpiry: Math.floor(Date.parse(body.quote_expiry) / 1000) }),
        },
        { destination },
      );
      id = minted.id;
      address = minted.deposit.address;
    }
    const payment = this.payments.get(id) ?? renderPayment(id, address, {
      metadata,
      ...(kind === undefined ? {} : { kind }),
      ...(hasAccount ? { owner: renderOwner(id, reference) } : {}),
    });
    this.payments.set(id, payment);
    return payment;
  }

  private find(id: string): ApiReply {
    const found = this.payments.get(id.toLowerCase());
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
