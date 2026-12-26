import {
  compileTransaction,
  getBase64EncodedWireTransaction,
  getSolanaErrorFromTransactionError,
  type Blockhash,
} from '@solana/kit';
import type { UnsignedSweep } from '@zkpay/core';
import { RpcError } from '../errors.js';
import type { JsonRpcClient } from '../rpc-client.js';
import type { SweepSimulation } from '../sweep-outcome.js';
import { SYSTEM_PROGRAM_ID } from './programs.js';
import { readSweepOutcome } from './sweep-outcome.js';
import { toTransactionMessage } from './transaction.js';

const INVALID_TRANSACTION = -32_602;

/** The node puts a recent blockhash in its place. */
const ANY_LIFETIME = { blockhash: SYSTEM_PROGRAM_ID as string as Blockhash, lastValidBlockHeight: 0n };

interface SimulationResult {
  readonly err: string | Readonly<Record<string, unknown>> | null;
  readonly logs: readonly string[] | null;
}

function describeFailure({ err, logs }: SimulationResult): string {
  const { message } = getSolanaErrorFromTransactionError(err ?? '');
  const lastLine = logs?.at(-1);
  return lastLine === undefined ? message : `${message} (${lastLine})`;
}

/**
 * Runs the sweep on the current state without signing or sending it. Throws when the cluster cannot
 * be read.
 */
export async function simulateSweep(
  unsigned: UnsignedSweep,
  { request }: JsonRpcClient,
): Promise<SweepSimulation> {
  const transaction = compileTransaction(toTransactionMessage(unsigned, ANY_LIFETIME));
  const config = {
    commitment: 'confirmed',
    encoding: 'base64',
    sigVerify: false,
    replaceRecentBlockhash: true,
  };
  try {
    const { value } = (await request({
      method: 'simulateTransaction',
      params: [getBase64EncodedWireTransaction(transaction), config],
    })) as { readonly value: SimulationResult };
    return value.err === null
      ? { ok: true, outcome: readSweepOutcome(unsigned, value.logs ?? []) }
      : { ok: false, error: describeFailure(value) };
  } catch (err: unknown) {
    if (err instanceof RpcError && err.rpcCode === INVALID_TRANSACTION) {
      return { ok: false, error: err.message };
    }
    throw err;
  }
}
