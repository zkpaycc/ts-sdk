import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { once } from 'node:events';
import type { Readable, Writable } from 'node:stream';

/** vitest can kill a test before it stops its node, but the pipe closes in any case. */
const RUN_UNTIL_THE_PIPE_CLOSES = 'trap "" INT TERM HUP; "$@" & exec >/dev/null; cat; kill -9 $!';

export type NodeProcess = ChildProcessByStdio<Writable, Readable, null>;

export function startNode(
  command: string,
  args: readonly string[],
  errors: 'inherit' | 'ignore' = 'inherit',
): NodeProcess {
  return spawn('sh', ['-c', RUN_UNTIL_THE_PIPE_CLOSES, 'sh', command, ...args], {
    stdio: ['pipe', 'pipe', errors],
  });
}

export async function stopNode(node: NodeProcess): Promise<void> {
  const ended = once(node, 'exit');
  node.stdin.end();
  await ended;
}
