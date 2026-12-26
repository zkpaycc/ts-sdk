import { PassThrough, Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTerminal, type TerminalProcess } from './terminal.js';

/** A terminal that records what it shows. In raw mode it shows nothing that is typed. */
class FakeStdin extends PassThrough {
  readonly isTTY = true;
  isRaw = false;

  setRawMode(isRaw: boolean): this {
    this.isRaw = isRaw;
    return this;
  }
}

function collect(stream: PassThrough): () => string {
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  return () => Buffer.concat(chunks).toString();
}

describe('createTerminal', () => {
  let stdin: FakeStdin;
  let shown: () => string;
  let printed: () => string;
  let terminal: ReturnType<typeof createTerminal>;

  beforeEach(() => {
    stdin = new FakeStdin();
    const [stdout, stderr] = [new PassThrough(), new PassThrough()];
    [printed, shown] = [collect(stdout), collect(stderr)];
    const process = { stdin, stdout, stderr, env: {} } as unknown as TerminalProcess;
    terminal = createTerminal(process);
  });
  afterEach(() => {
    stdin.destroy();
  });

  it('asks on stderr, so that stdout holds only the result', async () => {
    const answer = terminal.ask?.('Go? ');
    stdin.write('sweep\n');
    await expect(answer).resolves.toBe('sweep');
    expect(shown()).toBe('Go? ');
    expect(printed()).toBe('');
  });

  it('reads a secret in raw mode and shows nothing of it', async () => {
    const answer = terminal.askSecret?.('Key: ');
    expect(stdin.isRaw).toBe(true);
    for (const typed of ['0xse', 'cx', '\u007f', 'ret', '\r']) stdin.write(typed);
    await expect(answer).resolves.toBe('0xsecret');
    expect(stdin.isRaw).toBe(false);
    expect(shown()).toBe('Key: \n');
  });

  it('hides what is typed before it asks for a secret', async () => {
    const wasRaw: boolean[] = [];
    const stderr = new Writable({
      write(_chunk, _encoding, done) {
        wasRaw.push(stdin.isRaw);
        done();
      },
    });
    const process = { stdin, stdout: stderr, stderr, env: {} } as unknown as TerminalProcess;
    const answer = createTerminal(process).askSecret?.('Key: ');
    stdin.write('0xsecret\r');
    await answer;
    expect(wasRaw[0]).toBe(true);
  });

  it('can ask again after a secret', async () => {
    const secret = terminal.askSecret?.('Key: ');
    stdin.write('0xsecret\r');
    await secret;
    const answer = terminal.ask?.('Go? ');
    stdin.write('sweep\n');
    await expect(answer).resolves.toBe('sweep');
  });

  it('stops at Ctrl-C while it reads a secret', async () => {
    const answer = terminal.askSecret?.('Key: ');
    stdin.write('0xse\u0003');
    await expect(answer).rejects.toMatchObject({ exitCode: 1 });
    expect(stdin.isRaw).toBe(false);
  });

  it('cannot ask when a program calls it', () => {
    const process = { stdin: new PassThrough(), env: {} } as unknown as TerminalProcess;
    expect(createTerminal(process)).toMatchObject({ ask: undefined, askSecret: undefined });
  });
});
