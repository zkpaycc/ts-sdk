const LONGEST_PAUSE_MS = 60_000;

export interface FailedRead {
  readonly retryAfterMs: number;
}

interface PollingOptions {
  readonly intervalMs: number;
  readonly read: () => Promise<FailedRead | undefined>;
  readonly signal: AbortSignal;
}

export interface Polling {
  /** News arrive by themselves from now on. Reads once more, for what happened before. */
  readonly rest: () => void;
  readonly resume: () => void;
}

export function keepReading({ intervalMs, read, signal }: PollingOptions): Polling {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let isReading = false;
  let isResting = false;
  let hasMissedNews = false;

  function pauseAfter({ retryAfterMs }: FailedRead): number {
    const pause = Math.max(intervalMs * 2 ** (failures - 1), retryAfterMs);
    return Math.max(intervalMs, Math.min(pause, LONGEST_PAUSE_MS));
  }

  function readLater(pause: number): void {
    timer = setTimeout(() => void readNow(), pause);
  }

  function planNext(failed: FailedRead | undefined): void {
    if (signal.aborted) return;
    failures = failed === undefined ? 0 : failures + 1;
    if (failed !== undefined) readLater(pauseAfter(failed));
    else if (!isResting) readLater(intervalMs);
    else if (hasMissedNews) void readNow();
  }

  async function readNow(): Promise<void> {
    clearTimeout(timer);
    timer = undefined;
    isReading = true;
    hasMissedNews = false;
    let failed: FailedRead | undefined;
    try {
      failed = await read();
    } finally {
      isReading = false;
      planNext(failed);
    }
  }

  signal.addEventListener('abort', () => {
    clearTimeout(timer);
  });
  void readNow();

  return {
    rest() {
      isResting = true;
      hasMissedNews = true;
      if (!isReading && failures === 0) void readNow();
    },
    resume() {
      isResting = false;
      if (!isReading && timer === undefined) readLater(intervalMs);
    },
  };
}
