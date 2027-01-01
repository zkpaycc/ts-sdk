import { setTimeout as wait } from 'node:timers/promises';
import type { Clock, Io } from '../src/io.js';
import { runRecoverCli } from '../src/run.js';

export interface Person {
  readonly env?: Readonly<Record<string, string>>;
  readonly answer?: string | (() => Promise<string>);
  readonly secret?: string;
}

export interface Run {
  readonly exitCode: number;
  readonly out: string;
  readonly err: string;
  readonly json: unknown;
  readonly questions: readonly string[];
}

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

export async function runCli(
  args: readonly string[],
  { env = {}, answer, secret }: Person = {},
  clock: Clock = createJumpingClock(),
): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const questions: string[] = [];
  const reply = (text: Person['answer']): Io['ask'] =>
    text === undefined
      ? undefined
      : async (question) => {
          questions.push(question);
          return typeof text === 'string' ? text : await text();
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
