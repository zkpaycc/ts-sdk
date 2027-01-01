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

/** Until its failure is confirmed, the transaction can still succeed on another fork. */
function isSettled({ err, confirmationStatus }: SignatureStatus): boolean {
  return err === null || confirmationStatus === 'confirmed' || confirmationStatus === 'finalized';
}

/** `undefined` while nobody can say what became of the transaction. */
async function readOutcome(
  rpc: SolanaRpcLike,
  signature: string,
): Promise<SignatureStatus | undefined> {
  try {
    const { value } = (await rpc.request({
      method: 'getSignatureStatuses',
      params: [[signature]],
    })) as { readonly value: readonly (SignatureStatus | null)[] };
    return value.find((status) => status !== null && isSettled(status)) ?? undefined;
  } catch {
    return undefined;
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

/** Throws unless the network says that the payment went through. */
async function requireArrival(
  rpc: SolanaRpcLike,
  transaction: SignedTransaction,
  cause: unknown,
): Promise<void> {
  const signature = getSignatureFromTransaction(transaction);
  const outcome = await readOutcome(rpc, signature);
  if (outcome === undefined) {
    const lastValidBlockHeight = readLastBlockHeight(transaction);
    throw new PaymentUnconfirmedError({ cause, txHash: signature, lastValidBlockHeight });
  }
  if (outcome.err !== null) throw toFailure(signature, outcome.err);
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
  if (trial.err === ALREADY_PROCESSED) {
    await requireArrival(rpc, transaction, getSolanaErrorFromTransactionError(trial.err));
    return signature;
  }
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
    await requireArrival(rpc, transaction, cause);
  }
  return signature;
}
