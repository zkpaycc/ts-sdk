import { getSolanaErrorFromTransactionError } from '@solana/kit';
import type { UnsignedSweep } from '@zkpay/core';
import { RpcError } from '../errors.js';
import type { JsonRpcClient } from '../rpc-client.js';
import type { SweepSimulation } from '../sweep-outcome.js';
import { findFailure, simulate, type SimulationResult } from './simulation.js';
import { readSweepOutcome } from './sweep-outcome.js';
import { ANY_LIFETIME, toTransactionMessage } from './transaction.js';

const INVALID_TRANSACTION = -32_602;

function describeFailure(simulated: SimulationResult): string {
  const { message } = getSolanaErrorFromTransactionError(simulated.err ?? '');
  const failure = findFailure(simulated);
  return failure === undefined ? message : `${message} (${failure})`;
}

export async function simulateSweep(
  unsigned: UnsignedSweep,
  rpc: JsonRpcClient,
): Promise<SweepSimulation> {
  try {
    const simulated = await simulate(toTransactionMessage(unsigned, ANY_LIFETIME), rpc);
    return simulated.err === null
      ? { ok: true, outcome: readSweepOutcome(unsigned, simulated.logs ?? []) }
      : { ok: false, error: describeFailure(simulated) };
  } catch (err: unknown) {
    if (err instanceof RpcError && err.rpcCode === INVALID_TRANSACTION) {
      return { ok: false, error: err.message };
    }
    throw err;
  }
}
