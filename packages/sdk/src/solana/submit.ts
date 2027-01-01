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

interface SignatureStatus {
  readonly err: TransactionError | null;
  readonly confirmationStatus: 'processed' | 'confirmed' | 'finalized' | null;
}

export async function readLifetime(rpc: SolanaRpcLike): Promise<SolanaTransactionLifetime> {
  const { value } = (await rpc.request({
    method: 'getLatestBlockhash',
    params: [{ commitment: 'confirmed' }],
  })) as {
    readonly value: {
      readonly blockhash: Blockhash;
      readonly lastValidBlockHeight: number | string | bigint;
    };
  };
  return {
    blockhash: value.blockhash,
    lastValidBlockHeight: BigInt(value.lastValidBlockHeight),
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

/** A wallet can sign with a durable nonce instead, and such a transaction never expires. */
function readLastBlockHeight(transaction: SignedTransaction): bigint | undefined {
  return isTransactionWithBlockhashLifetime(transaction)
    ? transaction.lifetimeConstraint.lastValidBlockHeight
    : undefined;
}

function toFailure(signature: string, err: TransactionError): PaymentFailedError {
  const quote = quoteNetwork({ err, logs: null });
  const cause = getSolanaErrorFromTransactionError(err);
  return new PaymentFailedError(`its transaction ${signature} failed (${quote})`, { cause });
}

/**
 * The network tries the transaction before it is sent and not while, so that a refusal always means
 * that nothing went out. An error from sending proves nothing: a node can pass the transaction on
 * and then fail to answer.
 */
export async function submit(rpc: SolanaRpcLike, transaction: SignedTransaction): Promise<string> {
  requireSuccess(await simulateSigned(transaction, rpc));
  const signature = getSignatureFromTransaction(transaction);
  try {
    await rpc.request({
      method: 'sendTransaction',
      params: [
        getBase64EncodedWireTransaction(transaction),
        { encoding: 'base64', skipPreflight: true },
      ],
    });
  } catch (cause: unknown) {
    const outcome = await readOutcome(rpc, signature);
    if (outcome === undefined) {
      const lastValidBlockHeight = readLastBlockHeight(transaction);
      throw new PaymentUnconfirmedError({ cause, signature, lastValidBlockHeight });
    }
    if (outcome.err !== null) throw toFailure(signature, outcome.err);
  }
  return signature;
}
