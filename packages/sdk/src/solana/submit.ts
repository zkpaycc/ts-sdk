import {
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  getSolanaErrorFromTransactionError,
  isTransactionWithBlockhashLifetime,
  type Blockhash,
  type Transaction,
  type TransactionWithLifetime,
} from '@solana/kit';
import { PaymentFailedError, PaymentUnconfirmedError } from '../errors.js';
import { quoteNetwork, requireSuccess } from './refusal.js';
import type { SolanaRpcLike } from './rpc.js';
import { simulateSigned, type TransactionError } from './simulation.js';
import type { SolanaTransactionLifetime } from './transaction.js';

type SignedTransaction = Transaction & TransactionWithLifetime;

/** The same payment with the same blockhash has the same signature, so a second click is no second payment. */
const ALREADY_PROCESSED: TransactionError = 'AlreadyProcessed';
/** A node says this once the blockhash expired, also about a transaction that landed before. */
const BLOCKHASH_NOT_FOUND: TransactionError = 'BlockhashNotFound';
const HEIGHT_KIT_DOES_NOT_KNOW = 2n ** 64n - 1n;

interface SignatureStatus {
  readonly err: TransactionError | null;
  readonly confirmationStatus: 'processed' | 'confirmed' | 'finalized' | null;
}

export async function readLifetime(rpc: SolanaRpcLike): Promise<SolanaTransactionLifetime> {
  const { context, value } = (await rpc.request({
    method: 'getLatestBlockhash',
    params: [{ commitment: 'confirmed' }],
  })) as {
    readonly context: { readonly slot: number | string | bigint };
    readonly value: {
      readonly blockhash: Blockhash;
      readonly lastValidBlockHeight: number | string | bigint;
    };
  };
  return {
    blockhash: value.blockhash,
    lastValidBlockHeight: BigInt(value.lastValidBlockHeight),
    slot: BigInt(context.slot),
  };
}

type Outcome =
  | { readonly kind: 'arrived' | 'not-found' | 'unclear' }
  | { readonly kind: 'failed'; readonly err: TransactionError };

/** Until its failure is confirmed, the transaction can still succeed on another fork. */
function toOutcome(status: SignatureStatus | null | undefined): Outcome {
  if (status == null) return { kind: 'not-found' };
  const { err, confirmationStatus } = status;
  if (err === null) return { kind: 'arrived' };
  const isFinal = confirmationStatus === 'confirmed' || confirmationStatus === 'finalized';
  return isFinal ? { kind: 'failed', err } : { kind: 'unclear' };
}

async function readOutcome(
  rpc: SolanaRpcLike,
  signature: string,
  config?: { readonly searchTransactionHistory: true },
): Promise<Outcome> {
  try {
    const { value } = (await rpc.request({
      method: 'getSignatureStatuses',
      params: config === undefined ? [[signature]] : [[signature], config],
    })) as { readonly value: readonly (SignatureStatus | null)[] };
    return toOutcome(value[0]);
  } catch {
    return { kind: 'unclear' };
  }
}

/** A wallet can sign with a durable nonce, which never expires, or with a blockhash of its own. */
function readLastBlockHeight(transaction: SignedTransaction): bigint | undefined {
  if (!isTransactionWithBlockhashLifetime(transaction)) return undefined;
  const { lastValidBlockHeight } = transaction.lifetimeConstraint;
  return lastValidBlockHeight === HEIGHT_KIT_DOES_NOT_KNOW ? undefined : lastValidBlockHeight;
}

function toFailure(signature: string, err: TransactionError): PaymentFailedError {
  const quote = quoteNetwork({ err, logs: null });
  const cause = getSolanaErrorFromTransactionError(err);
  return new PaymentFailedError(`its transaction ${signature} failed (${quote})`, { cause });
}

function requireArrival(outcome: Outcome, transaction: SignedTransaction, cause: unknown): void {
  if (outcome.kind === 'arrived') return;
  const signature = getSignatureFromTransaction(transaction);
  if (outcome.kind === 'failed') throw toFailure(signature, outcome.err);
  const lastValidBlockHeight = readLastBlockHeight(transaction);
  throw new PaymentUnconfirmedError({ cause, txHash: signature, lastValidBlockHeight });
}

/** Whether the same transaction arrived in an earlier call. Throws when it failed then, and when nobody can say. */
async function hasArrivedBefore(
  rpc: SolanaRpcLike,
  transaction: SignedTransaction,
  err: TransactionError | null,
): Promise<boolean> {
  if (err !== ALREADY_PROCESSED && err !== BLOCKHASH_NOT_FOUND) return false;
  const isExpired = err === BLOCKHASH_NOT_FOUND;
  const signature = getSignatureFromTransaction(transaction);
  const outcome = await readOutcome(
    rpc,
    signature,
    isExpired ? { searchTransactionHistory: true } : undefined,
  );
  if (isExpired && outcome.kind === 'not-found') return false;
  requireArrival(outcome, transaction, getSolanaErrorFromTransactionError(err));
  return true;
}

/**
 * The network tries the transaction before it is sent and not while, so that a refusal always means
 * that nothing went out. An error from sending proves nothing: a node can pass the transaction on
 * and then fail to answer.
 */
export async function submit(
  rpc: SolanaRpcLike,
  transaction: SignedTransaction,
  slot: bigint | undefined,
): Promise<string> {
  const signature = getSignatureFromTransaction(transaction);
  const trial = await simulateSigned(transaction, rpc, slot);
  if (await hasArrivedBefore(rpc, transaction, trial.err)) return signature;
  requireSuccess(trial);
  try {
    await rpc.request({
      method: 'sendTransaction',
      params: [
        getBase64EncodedWireTransaction(transaction),
        { encoding: 'base64', skipPreflight: true },
      ],
    });
  } catch (cause: unknown) {
    requireArrival(await readOutcome(rpc, signature), transaction, cause);
  }
  return signature;
}
