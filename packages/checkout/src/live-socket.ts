const PING_MS = 25_000;
const FIRST_PAUSE_MS = 1_000;
const LONGEST_PAUSE_MS = 30_000;

export interface LiveSocketOptions {
  readonly url: string;
  readonly WebSocketCtor: typeof WebSocket;
  readonly onOpen: () => void;
  readonly onMessage: (data: string) => void;
  readonly onClose: () => void;
}

/** Spreads the pages out, so that they do not all come back in the same second. */
function pauseAfter(failures: number): number {
  const pause = Math.min(LONGEST_PAUSE_MS, FIRST_PAUSE_MS * 2 ** failures);
  return pause * (0.8 + Math.random() * 0.4);
}

export function keepSocketOpen({
  url,
  WebSocketCtor,
  onOpen,
  onMessage,
  onClose,
}: LiveSocketOptions): () => void {
  let isStopped = false;
  let failures = 0;
  let socket: WebSocket | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;
  let reconnect: ReturnType<typeof setTimeout> | undefined;

  function connect(): void {
    const current = new WebSocketCtor(url);
    socket = current;
    current.addEventListener('open', () => {
      if (isStopped) {
        current.close();
        return;
      }
      failures = 0;
      ping = setInterval(() => {
        current.send('ping');
      }, PING_MS);
      onOpen();
    });
    current.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
      if (!isStopped && typeof data === 'string' && data !== 'pong') onMessage(data);
    });
    current.addEventListener('close', () => {
      clearInterval(ping);
      if (isStopped) return;
      reconnect = setTimeout(connect, pauseAfter(failures));
      failures += 1;
      onClose();
    });
  }
  connect();

  return () => {
    isStopped = true;
    clearInterval(ping);
    clearTimeout(reconnect);
    socket?.close();
  };
}
