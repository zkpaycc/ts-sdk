import {
  compileTransaction,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  getSolanaErrorFromTransactionError,
  signTransaction,
  type Blockhash,
  type KeyPairSigner,
} from '@solana/kit';
import type { SweepOutcome, UnsignedSweep } from '@zkpay/core';
import {
  SOLANA_MAX_SUPPORTED_TRANSACTION_VERSION,
  type FetchSolanaReader,
} from '@zkpay/chains/solana';
import {
  readSweepOutcome,
  toTransactionMessage,
  type SolanaTransactionLifetime,
} from '@zkpay/chains/solana/sweep';
import type { SignedTransaction, TransactionStatus } from '../../broadcast.js';

type Request = FetchSolanaReader['request'];

/** Longer than a blockhash lives, so that an expired transaction shows as such. */
const WAIT_MS = 3 * 60_000;
const CONFIRMED = { commitment: 'confirmed' };

type TransactionError = Parameters<typeof getSolanaErrorFromTransactionError>[0];

interface SignatureStatus {
  readonly err: TransactionError | null;
  readonly confirmationStatus: 'processed' | 'confirmed' | 'finalized' | null;
}

interface LandedTransaction {
  readonly meta: { readonly logMessages: readonly string[] | null } | null;
}

/** Without logs nobody can say what the transaction moved. */
function toOutcome(sweep: UnsignedSweep, logs: readonly string[] | null): SweepOutcome {
  if (logs !== null) return readSweepOutcome(sweep, logs);
  const unconfirmed = sweep.summary.assets.map(({ asset }) => {
    return { asset, reason: 'records-truncated' } as const;
  });
  return { swept: [], unconfirmed };
}

async function readLifetime(request: Request): Promise<SolanaTransactionLifetime> {
  const { value } = (await request({ method: 'getLatestBlockhash', params: [CONFIRMED] })) as {
    readonly value: { readonly blockhash: Blockhash; readonly lastValidBlockHeight: number };
  };
  return { ...value, lastValidBlockHeight: BigInt(value.lastValidBlockHeight) };
}

export async function exportSweep(sweep: UnsignedSweep, request: Request): Promise<string> {
  const lifetime = await readLifetime(request);
  return getBase64EncodedWireTransaction(compileTransaction(toTransactionMessage(sweep, lifetime)));
}

export async function signSweep(
  sweep: UnsignedSweep,
  { keyPair }: KeyPairSigner,
  request: Request,
): Promise<SignedTransaction<SweepOutcome>> {
  const lifetime = await readLifetime(request);
  const message = toTransactionMessage(sweep, lifetime);
  const transaction = await signTransaction([keyPair], compileTransaction(message));
  const wire = getBase64EncodedWireTransaction(transaction);
  const id = getSignatureFromTransaction(transaction);

  /** `undefined` while the node does not have the transaction yet. */
  async function readLogs(): Promise<readonly string[] | null | undefined> {
    const config = {
      ...CONFIRMED,
      encoding: 'base64',
      maxSupportedTransactionVersion: SOLANA_MAX_SUPPORTED_TRANSACTION_VERSION,
    };
    const landed = (await request({
      method: 'getTransaction',
      params: [id, config],
    })) as LandedTransaction | null;
    return landed?.meta?.logMessages;
  }

  async function readStatus(): Promise<TransactionStatus<SweepOutcome>> {
    const { value } = (await request({
      method: 'getSignatureStatuses',
      params: [[id], { searchTransactionHistory: true }],
    })) as { readonly value: readonly (SignatureStatus | null)[] };
    const status = value[0] ?? null;
    if (status === null) {
      const height = (await request({ method: 'getBlockHeight', params: [CONFIRMED] })) as number;
      return BigInt(height) > lifetime.lastValidBlockHeight
        ? { state: 'lost', reason: 'the network did not take it in time' }
        : { state: 'unknown' };
    }
    if (status.confirmationStatus === 'processed') return { state: 'pending' };
    if (status.err !== null) {
      return { state: 'failed', reason: getSolanaErrorFromTransactionError(status.err).message };
    }
    const logs = await readLogs();
    if (logs === undefined) return { state: 'pending' };
    return { state: 'landed', result: toOutcome(sweep, logs) };
  }

  return {
    id,
    waitMs: WAIT_MS,
    send: async () => {
      const config = { encoding: 'base64', preflightCommitment: 'confirmed' };
      await request({ method: 'sendTransaction', params: [wire, config] });
    },
    readStatus,
  };
}
