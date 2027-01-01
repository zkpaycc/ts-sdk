import { EXIT_CODES } from '../errors.js';
import type { Report } from '../output.js';
import type { SweepResult } from './result.js';
import type { SentSweep } from './send.js';

export function toFailure({ result, txHashes, problems }: SentSweep): Report['failure'] {
  const { open } = result;
  if (open.length === 0) return undefined;
  if (txHashes.length > 0) {
    const message = problems.length > 0 ? problems.join('\n') : 'Not every asset was forwarded.';
    return { exitCode: EXIT_CODES.notConfirmed, message };
  }
  if (problems.length > 0) {
    const message = [...problems, 'Nothing was sent.'].join('\n');
    return { exitCode: EXIT_CODES.unreadable, message };
  }
  if (open.some(({ reason }) => reason === 'balance-unreadable')) {
    const message = 'Nothing was sent, because not every balance could be read.';
    return { exitCode: EXIT_CODES.unreadable, message };
  }
  const message = 'Nothing was sent, because the dry run shows that nothing would be forwarded.';
  return { exitCode: EXIT_CODES.wouldMoveNothing, message };
}

/** For a plan that this tool does not send itself. */
export function toPlanFailure(expected: SweepResult): Report['failure'] {
  if (expected.swept.length === 0) return toFailure({ result: expected, txHashes: [], problems: [] });
  if (expected.open.length === 0) return undefined;
  const message = 'The unsigned transactions do not forward every asset.';
  return { exitCode: EXIT_CODES.notConfirmed, message };
}
