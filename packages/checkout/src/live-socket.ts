const PING_MS = 25_000;
const FIRST_PAUSE_MS = 1_000;
const LONGEST_PAUSE_MS = 30_000;

interface LiveSocketOptions {
  readonly url: string;
  readonly WebSocketCtor: typeof WebSocket;
  readonly onOpen: () => void;
  readonly onMessage: (data: string) => void;
  readonly onClose: () => void;
}

function withJitter(pause: number): number {
  return pause * (0.5 + Math.random());
}

export function keepSocketOpen({
  url,
  WebSocketCtor,
  onOpen,
  onMessage,
  onClose,
}: LiveSocketOptions): () => void {
  let failures = 0;
  let socket: WebSocket | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;
  let reconnect: ReturnType<typeof setTimeout> | undefined;

  /** Safari and Firefox throw when the Content Security Policy of the page forbids the server. */
  function createSocket(): WebSocket | undefined {
    try {
      return new WebSocketCtor(url);
    } catch {
      return undefined;
    }
  }

  function hangUp(): void {
    clearInterval(ping);
    const last = socket;
    socket = undefined;
    last?.close();
  }

  function connectLater(): void {
    hangUp();
    const pause = Math.min(LONGEST_PAUSE_MS, FIRST_PAUSE_MS * 2 ** failures);
    failures += 1;
    reconnect = setTimeout(connect, withJitter(pause));
    onClose();
  }

  function keepAwake(current: WebSocket): void {
    let hasAnswered = true;
    current.addEventListener('message', () => {
      hasAnswered = true;
    });
    ping = setInterval(() => {
      if (!hasAnswered) {
        connectLater();
        return;
      }
      failures = 0;
      hasAnswered = false;
      current.send('ping');
    }, PING_MS);
  }

  function connect(): void {
    const current = createSocket();
    socket = current;
    if (current === undefined) {
      connectLater();
      return;
    }
    current.addEventListener('open', () => {
      if (socket !== current) return;
      keepAwake(current);
      onOpen();
    });
    current.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
      if (socket === current && typeof data === 'string' && data !== 'pong') onMessage(data);
    });
    current.addEventListener('close', () => {
      if (socket === current) connectLater();
    });
  }
  connect();

  return () => {
    clearTimeout(reconnect);
    hangUp();
  };
}
