import { RpcError } from '@zkpay/sdk';
import { messageOf } from './errors.js';
import type { Clock } from './io.js';

export type TransactionStatus<T> =
  | { readonly state: 'unknown' | 'pending' }
  | { readonly state: 'landed'; readonly result: T }
  | { readonly state: 'failed'; readonly reason: string; readonly conflict?: boolean }
  | { readonly state: 'lost'; readonly reason: string };

export interface SignedTransaction<T> {
  readonly id: string;
  readonly waitMs: number;
  /** Has to send the same bytes every time, or a second call could pay twice. */
  readonly send: () => Promise<void>;
  readonly readStatus: () => Promise<TransactionStatus<T>>;
}

export interface FailedDelivery {
  readonly kind: 'refused' | 'failed' | 'unknown';
  readonly reason: string;
  readonly conflict?: boolean;
}

export type Delivery<T> = { readonly kind: 'landed'; readonly result: T } | FailedDelivery;

type Offer =
  | { readonly kind: 'accepted' }
  | { readonly kind: 'refused' | 'unclear'; readonly reason: string };

type Reading<T> = TransactionStatus<T> | { readonly state: 'unreadable'; readonly reason: string };

const NOT_IN_A_BLOCK = 'no block has it yet';
const ROUND_MS = 1_000;
/** One round can ask a node that lags behind the others. */
const ROUNDS_TO_BE_SURE = 3;

async function offer(transaction: SignedTransaction<unknown>): Promise<Offer> {
  try {
    await transaction.send();
    return { kind: 'accepted' };
  } catch (err: unknown) {
    return { kind: err instanceof RpcError ? 'refused' : 'unclear', reason: messageOf(err) };
  }
}

async function readStatus<T>(transaction: SignedTransaction<T>): Promise<Reading<T>> {
  try {
    return await transaction.readStatus();
  } catch (err: unknown) {
    return { state: 'unreadable', reason: messageOf(err) };
  }
}

function reasonOf(result: Offer | Reading<unknown>): string | undefined {
  return 'reason' in result ? result.reason : undefined;
}

/** A refusal proves nothing once an earlier answer, such as a timeout, was unclear. */
export async function deliver<T>(
  transaction: SignedTransaction<T>,
  { now, sleep }: Clock,
): Promise<Delivery<T>> {
  const deadline = now() + transaction.waitMs;
  let mayBeSent = false;
  let isKnown = false;
  let verdicts = 0;
  let reason = NOT_IN_A_BLOCK;
  while (now() < deadline) {
    const sending: Offer = isKnown ? { kind: 'accepted' } : await offer(transaction);
    mayBeSent ||= sending.kind !== 'refused';
    const status = await readStatus(transaction);
    if (status.state === 'landed') return { kind: 'landed', result: status.result };
    if (status.state === 'failed') {
      return {
        kind: 'failed',
        reason: status.reason,
        ...(status.conflict ? { conflict: true } : {}),
      };
    }

    isKnown = status.state === 'pending';
    const isRefused = sending.kind === 'refused' && !mayBeSent && status.state === 'unknown';
    const isLost = status.state === 'lost';
    verdicts = isRefused || isLost ? verdicts + 1 : 0;
    reason = reasonOf(status) ?? reasonOf(sending) ?? NOT_IN_A_BLOCK;
    if (verdicts === ROUNDS_TO_BE_SURE) return { kind: isLost ? 'failed' : 'refused', reason };
    await sleep(ROUND_MS);
  }
  return { kind: 'unknown', reason };
}

export function describeFailure(id: string, { kind, reason }: FailedDelivery): string {
  switch (kind) {
    case 'refused':
      return `The RPC refused the transaction ${id}: ${reason}`;
    case 'failed':
      return `The transaction ${id} failed: ${reason}`;
    case 'unknown':
      return `The transaction ${id} was sent, but its outcome is not known: ${reason}\nLook it up before you try again.`;
  }
}
