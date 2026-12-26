import { RpcError, TransportError } from '@zkpay/sdk';
import { describe, expect, it } from 'vitest';
import { createJumpingClock } from '../test/io.js';
import { deliver, describeFailure, type TransactionStatus } from './broadcast.js';

const UNKNOWN = { state: 'unknown' } as const;
const PENDING = { state: 'pending' } as const;
const LANDED = { state: 'landed', result: 'what it did' } as const;
const LOST = { state: 'lost', reason: 'too late' } as const;
const REFUSAL = new RpcError('The node', { message: 'nonce too low' });
const REASON = 'The node answered: nonce too low';
const NO_ANSWER = new TransportError('The RPC did not answer');

type Step = Error | TransactionStatus<string>;

/** The last entry of each list answers all later rounds. */
async function run(sends: readonly (Error | undefined)[], statuses: readonly Step[]) {
  let sent = 0;
  let read = 0;
  const delivery = await deliver(
    {
      id: 'tx',
      waitMs: 60_000,
      send: () => {
        const answer = sends[Math.min(sent, sends.length - 1)];
        sent += 1;
        return answer === undefined ? Promise.resolve() : Promise.reject(answer);
      },
      readStatus: () => {
        const answer = statuses[Math.min(read, statuses.length - 1)] ?? UNKNOWN;
        read += 1;
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      },
    },
    createJumpingClock(),
  );
  return { delivery, sent, read };
}

const SUCCESS = { kind: 'landed', result: 'what it did' };

describe('deliver', () => {
  it('reports what the transaction did', async () => {
    expect(await run([undefined], [LANDED])).toEqual({ delivery: SUCCESS, sent: 1, read: 1 });
  });

  it('waits for a pending transaction without sending it again', async () => {
    expect(await run([undefined], [PENDING, PENDING, LANDED])).toMatchObject({
      delivery: SUCCESS,
      sent: 1,
    });
  });

  it('offers it again as long as no node knows it', async () => {
    expect(await run([undefined], [UNKNOWN, UNKNOWN, LANDED])).toMatchObject({
      delivery: SUCCESS,
      sent: 3,
    });
  });

  it('believes the chain and not the refusal', async () => {
    expect(await run([REFUSAL], [UNKNOWN, LANDED])).toMatchObject({ delivery: SUCCESS });
  });

  it('gives up after three refusals of a transaction that nobody knows', async () => {
    expect(await run([REFUSAL], [UNKNOWN])).toEqual({
      delivery: { kind: 'refused', reason: REASON },
      sent: 3,
      read: 3,
    });
  });

  it.each<[string, Error | undefined]>([
    ['an attempt without an answer', NO_ANSWER],
    ['an accepted attempt', undefined],
  ])('does not call it refused after %s', async (_name, first) => {
    const { delivery } = await run([first, REFUSAL], [UNKNOWN]);
    expect(delivery).toEqual({ kind: 'unknown', reason: REASON });
  });

  it('does not call it refused while its status cannot be read', async () => {
    const { delivery } = await run([REFUSAL], [NO_ANSWER]);
    expect(delivery).toEqual({ kind: 'unknown', reason: 'The RPC did not answer' });
  });

  it('reports a transaction that failed on the chain', async () => {
    const { delivery } = await run([undefined], [{ state: 'failed', reason: 'it reverted' }]);
    expect(delivery).toEqual({ kind: 'failed', reason: 'it reverted' });
  });

  it('believes only the third answer that the transaction can no longer land', async () => {
    expect(await run([undefined], [LOST, LOST, LANDED])).toMatchObject({ delivery: SUCCESS });
    expect(await run([undefined], [LOST])).toMatchObject({
      delivery: { kind: 'failed', reason: 'too late' },
      read: 3,
    });
  });

  it.each<[string, readonly (Error | undefined)[], TransactionStatus<string>]>([
    ['the transaction can no longer land', [undefined], LOST],
    ['the node refuses it', [REFUSAL], UNKNOWN],
  ])('counts only answers in a row that %s', async (_what, sends, verdict) => {
    const answers = [verdict, verdict, NO_ANSWER, verdict, verdict, LANDED];

    expect(await run(sends, answers)).toMatchObject({ delivery: SUCCESS });
  });

  it('stops waiting when the time is up', async () => {
    expect(await run([undefined], [PENDING])).toMatchObject({
      delivery: { kind: 'unknown', reason: 'no block has it yet' },
      sent: 1,
      read: 60,
    });
  });
});

describe('describeFailure', () => {
  it.each(['refused', 'failed', 'unknown'] as const)('names a transaction that is %s', (kind) => {
    const text = describeFailure('0xabc', { kind, reason: 'the reason' });
    expect(text).toContain('0xabc');
    expect(text).toContain('the reason');
  });
});
