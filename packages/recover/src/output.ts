import type { AssetRef } from '@zkpay/core';
import { EXIT_CODES, type CliError, type ExitCode } from './errors.js';
import type { Io } from './io.js';

/** What a command prints: `data` with `--json`, `lines` without. */
export interface Report {
  readonly data: Readonly<Record<string, unknown>>;
  readonly lines: readonly string[];
  /** Set when the command did not do all that it was asked. */
  readonly failure?: { readonly exitCode: ExitCode; readonly message: string };
}

type Output = Pick<Io, 'stdout' | 'stderr'>;

function printJson(data: unknown, { stdout }: Output): void {
  stdout(JSON.stringify(data, null, 2));
}

export function printReport({ data, lines, failure }: Report, json: boolean, output: Output): ExitCode {
  if (json) {
    const { message: error, exitCode } = failure ?? {};
    printJson(failure === undefined ? data : { ...data, error, exitCode }, output);
  } else {
    for (const line of lines) output.stdout(line);
    if (failure !== undefined) output.stderr(failure.message);
  }
  return failure?.exitCode ?? EXIT_CODES.done;
}

export function printError(
  { message, exitCode, details }: CliError,
  json: boolean,
  output: Output,
): ExitCode {
  if (json) printJson({ error: message, exitCode, details }, output);
  else output.stderr(message);
  return exitCode;
}

/** `null` when nobody said how many decimals the token has. */
export function describeAsset({ caip19, decimals }: AssetRef): {
  readonly asset: string;
  readonly decimals: number | null;
} {
  return { asset: caip19, decimals: decimals ?? null };
}
