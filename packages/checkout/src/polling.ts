import type { FailedReading, Reading } from './payment-request.js';

const LONGEST_PAUSE_MS = 60_000;

interface PollingOptions {
  readonly intervalMs: number;
  /** Runs no code of the page, so that a bug there can't stop the polling. */
  readonly read: () => Promise<Reading>;
  readonly onReading: (reading: Reading) => void;
  readonly signal: AbortSignal;
}

export interface Polling {
  /** News arrive by themselves from now on. Reads once more, for what happened before. */
  readonly rest: () => void;
  readonly resume: () => void;
}

export function keepReading({ intervalMs, read, onReading, signal }: PollingOptions): Polling {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let isReading = false;
  let isResting = false;
  let hasMissedNews = false;

  function pauseAfter({ retryAfterMs }: FailedReading): number {
    const pause = Math.max(intervalMs * 2 ** (failures - 1), retryAfterMs);
    return Math.max(intervalMs, Math.min(pause, LONGEST_PAUSE_MS));
  }

  function readLater(pause: number): void {
    timer = setTimeout(() => void readNow(), pause);
  }

  function planNext(reading: Reading): void {
    if ('error' in reading) {
      failures += 1;
      readLater(pauseAfter(reading));
      return;
    }
    failures = 0;
    if (!isResting) readLater(intervalMs);
    else if (hasMissedNews) void readNow();
  }

  async function readNow(): Promise<void> {
    clearTimeout(timer);
    timer = undefined;
    isReading = true;
    hasMissedNews = false;
    const reading = await read();
    isReading = false;
    if (signal.aborted) return;
    planNext(reading);
    onReading(reading);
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
