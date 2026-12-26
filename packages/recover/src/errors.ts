export const EXIT_CODES = Object.freeze({
  done: 0,
  usage: 1,
  invalidId: 2,
  unsupported: 3,
  nothingToSweep: 4,
  wouldMoveNothing: 5,
  notConfirmed: 6,
  unreadable: 7,
} as const);

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];

/** Ends the command. The message never repeats an argument, because it can hold a key or a password. */
export class CliError extends Error {
  override readonly name = 'CliError';
  readonly exitCode: ExitCode;
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(exitCode: ExitCode, message: string, details?: Readonly<Record<string, unknown>>) {
    super(message);
    this.exitCode = exitCode;
    this.details = details;
  }
}

export function usageError(message: string): CliError {
  return new CliError(EXIT_CODES.usage, message);
}

export function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** A command that sent something reports it itself, so any other error means that nothing was sent. */
export function toCliError(err: unknown): CliError {
  if (err instanceof CliError) return err;
  return new CliError(EXIT_CODES.unreadable, `${messageOf(err)}\nNothing was sent.`);
}
