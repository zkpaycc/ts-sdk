import { describe, expect, it } from 'vitest';
import { USDC, USDT, makeSweep } from '../../test/sweeps.js';
import { EXIT_CODES } from '../errors.js';
import { toFailure, toPlanFailure } from './failure.js';
import type { SentSweep } from './send.js';

const REFUSED = { asset: USDC, reason: 'dry-run-failed' } as const;
const UNREAD = { asset: USDT, reason: 'balance-unreadable' } as const;
const SWEPT = makeSweep(100n, USDT).summary.assets;

const failureOf = ({ problems = [], txHashes = [], ...result }: Partial<SentSweep>) =>
  toFailure({ result: { swept: [], open: [], ...result.result }, txHashes, problems });

it('is none when nothing stays', () => {
  expect(failureOf({ result: { swept: SWEPT, open: [] }, txHashes: ['tx-1'] })).toBeUndefined();
});

it('is none when somebody else forwarded everything before the first transaction', () => {
  expect(failureOf({})).toBeUndefined();
});

it.each<[string, Partial<SentSweep>, number, string]>([
  [
    'something was sent and an asset stays',
    { result: { swept: SWEPT, open: [REFUSED] }, txHashes: ['tx-1'] },
    EXIT_CODES.notConfirmed,
    'Not every asset was forwarded.',
  ],
  [
    'a transaction failed',
    { result: { swept: [], open: [REFUSED] }, txHashes: ['tx-1'], problems: ['tx-1 failed'] },
    EXIT_CODES.notConfirmed,
    'tx-1 failed',
  ],
  [
    'no transaction could be made',
    { result: { swept: [], open: [REFUSED] }, problems: ['no answer'] },
    EXIT_CODES.unreadable,
    'no answer\nNothing was sent.',
  ],
  [
    'nothing was sent and a balance is not known',
    { result: { swept: [], open: [REFUSED, UNREAD] } },
    EXIT_CODES.unreadable,
    'Nothing was sent, because not every balance could be read.',
  ],
  [
    'nothing would move',
    { result: { swept: [], open: [REFUSED] } },
    EXIT_CODES.wouldMoveNothing,
    'Nothing was sent, because the dry run shows that nothing would be forwarded.',
  ],
])('says when %s', (_, sent, exitCode, message) => {
  expect(failureOf(sent)).toEqual({ exitCode, message });
});

describe('toPlanFailure', () => {
  it('is none when the plan forwards everything', () => {
    expect(toPlanFailure({ swept: SWEPT, open: [] })).toBeUndefined();
  });

  it('says when the plan leaves an asset out', () => {
    expect(toPlanFailure({ swept: SWEPT, open: [REFUSED] })).toEqual({
      exitCode: EXIT_CODES.notConfirmed,
      message: 'The unsigned transactions do not forward every asset.',
    });
  });

  it('says when the plan forwards nothing', () => {
    expect(toPlanFailure({ swept: [], open: [REFUSED] })).toMatchObject({
      exitCode: EXIT_CODES.wouldMoveNothing,
    });
  });
});
