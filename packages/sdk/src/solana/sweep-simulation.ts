import { getSolanaErrorFromTransactionError } from '@solana/kit';
import type { UnsignedSweep } from '@zkpay/core';
import { RpcError } from '../errors.js';
import type { JsonRpcClient } from '../rpc-client.js';
import type { SweepSimulation } from '../sweep-outcome.js';
import { readSweepOutcome } from './sweep-outcome.js';
import { ANY_LIFETIME, toSimulationRequest, toTransactionMessage } from './transaction.js';

const INVALID_TRANSACTION = -32_602;

interface SimulationResult {
  readonly err: string | Readonly<Record<string, unknown>> | null;
  readonly logs: readonly string[] | null;
}

function describeFailure({ err, logs }: SimulationResult): string {
  const { message } = getSolanaErrorFromTransactionError(err ?? '');
  const lastLine = logs?.at(-1);
  return lastLine === undefined ? message : `${message} (${lastLine})`;
}

export async function simulateSweep(
  unsigned: UnsignedSweep,
  { request }: JsonRpcClient,
): Promise<SweepSimulation> {
  const simulation = toSimulationRequest(toTransactionMessage(unsigned, ANY_LIFETIME));
  try {
    const { value } = (await request(simulation)) as { readonly value: SimulationResult };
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
