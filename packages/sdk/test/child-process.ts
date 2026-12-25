import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { once } from 'node:events';
import type { Readable, Writable } from 'node:stream';

/**
 * The pipe closes however we end. vitest kills the process of a test whose hook ran out of time, so
 * nobody stops its node, and the node would run for ever.
 */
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
