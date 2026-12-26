export interface Clock {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
}

/** Asks the person at the terminal. */
export type Ask = (question: string) => Promise<string>;

/** Everything outside of the process that the CLI talks to, apart from the RPC endpoints. */
export interface Io {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** `undefined` when nobody is at the terminal. */
  readonly ask: Ask | undefined;
  /** Like `ask`, without showing what is typed. */
  readonly askSecret: Ask | undefined;
  readonly clock: Clock;
}
