import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';

/** Returns once the process is gone, also when it ended by itself before. */
export async function stopProcess(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill();
  await once(child, 'exit');
}
