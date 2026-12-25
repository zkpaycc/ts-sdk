import { setTimeout as wait } from 'node:timers/promises';
import type { Clock, Io } from '../src/io.js';
import { runRecoverCli } from '../src/run.js';

export interface Person {
  readonly env?: Readonly<Record<string, string>>;
  /** What the person types at the question. Without it, nobody is at the terminal. */
  readonly answer?: string;
  readonly secret?: string;
}

export interface Run {
  readonly exitCode: number;
  readonly out: string;
  readonly err: string;
  /** The JSON document that `--json` prints. */
  readonly json: unknown;
  /** What the person was asked. */
  readonly questions: readonly string[];
}

/** Jumps ahead instead of waiting. */
export function createJumpingClock(): Clock {
  let time = 0;
  return {
    now: () => time,
    sleep: (ms) => {
      time += ms;
      return Promise.resolve();
    },
  };
}

const SPEED = 20;

/** For a real network, which needs time to land a transaction. */
export const FAST_CLOCK: Clock = {
  now: () => Date.now() * SPEED,
  sleep: (ms) => wait(ms / SPEED),
};

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Runs the CLI as its `bin` does. */
export async function runCli(
  args: readonly string[],
  { env = {}, answer, secret }: Person = {},
  clock: Clock = createJumpingClock(),
): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const questions: string[] = [];
  const reply = (text: string | undefined): Io['ask'] =>
    text === undefined
      ? undefined
      : (question) => {
          questions.push(question);
          return Promise.resolve(text);
        };
  const exitCode = await runRecoverCli(args, {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    env,
    ask: reply(answer),
    askSecret: reply(secret),
    clock,
  });
  const text = out.join('\n');
  return { exitCode, out: text, err: err.join('\n'), json: parseJson(text), questions };
}
