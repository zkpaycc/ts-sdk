export interface Clock {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
}

export type Ask = (question: string) => Promise<string>;

export interface Io {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly ask: Ask | undefined;
  readonly askSecret: Ask | undefined;
  readonly clock: Clock;
}
