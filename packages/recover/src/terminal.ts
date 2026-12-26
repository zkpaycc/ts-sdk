import readline from 'node:readline/promises';
import { setTimeout as wait } from 'node:timers/promises';
import type { ReadStream, WriteStream } from 'node:tty';
import { usageError } from './errors.js';
import type { Io } from './io.js';

const CTRL_C = '\u0003';
const ENTER = new Set(['\r', '\n']);
const ERASE = new Set(['\u007f', '\b']);

export type TerminalProcess = Pick<NodeJS.Process, 'env'> & {
  readonly stdin: ReadStream;
  readonly stdout: Pick<WriteStream, 'write'>;
  readonly stderr: WriteStream;
};

async function askAt({ stdin, stderr }: TerminalProcess, question: string): Promise<string> {
  const lines = readline.createInterface({ input: stdin, output: stderr });
  try {
    return await lines.question(question);
  } finally {
    lines.close();
  }
}

/** In raw mode the terminal shows nothing of what is typed, and hands over Ctrl-C as a character. */
async function askSecretAt({ stdin, stderr }: TerminalProcess, question: string): Promise<string> {
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  stderr.write(question);
  let secret = '';
  try {
    for await (const typed of stdin.iterator({ destroyOnReturn: false }) as AsyncIterable<string>) {
      for (const character of typed) {
        if (character === CTRL_C) throw usageError('Stopped at the prompt for the key');
        if (ENTER.has(character)) return secret;
        secret = ERASE.has(character) ? secret.slice(0, -1) : secret + character;
      }
    }
    return secret;
  } finally {
    stdin.setRawMode(false);
    stdin.pause();
    stderr.write('\n');
  }
}

export function createTerminal(process: TerminalProcess): Io {
  const isInteractive = process.stdin.isTTY;
  return {
    stdout: (text) => process.stdout.write(`${text}\n`),
    stderr: (text) => process.stderr.write(`${text}\n`),
    env: process.env,
    ask: isInteractive ? (question) => askAt(process, question) : undefined,
    askSecret: isInteractive ? (question) => askSecretAt(process, question) : undefined,
    clock: { now: Date.now, sleep: async (ms) => { await wait(ms); } },
  };
}
