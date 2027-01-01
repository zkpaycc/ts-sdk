export class FakeSocket extends EventTarget {
  static opened: FakeSocket[] = [];
  static isBlocked = false;

  static get latest(): FakeSocket {
    const socket = FakeSocket.opened.at(-1);
    if (socket === undefined) throw new Error('No socket was opened');
    return socket;
  }

  readonly url: string;
  readonly sent: string[] = [];
  isClosed = false;
  isSilent = false;

  constructor(url: string) {
    super();
    if (FakeSocket.isBlocked) throw new DOMException('Blocked', 'SecurityError');
    this.url = url;
    FakeSocket.opened.push(this);
  }

  send(text: string): void {
    this.sent.push(text);
    if (text === 'ping' && !this.isSilent) this.receive('pong');
  }

  close(): void {
    this.isClosed = true;
  }

  open(): void {
    this.dispatchEvent(new Event('open'));
  }

  drop(): void {
    this.dispatchEvent(new Event('close'));
  }

  receive(data: unknown): void {
    const text = typeof data === 'string' ? data : JSON.stringify(data);
    this.dispatchEvent(new MessageEvent('message', { data: text }));
  }
}

export const FakeWebSocket = FakeSocket as unknown as typeof WebSocket;
