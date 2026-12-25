import type { UnsignedSweep } from '@zkpay/core';
import { RpcError } from '../errors.js';
import type { SweepSimulation } from '../sweep-outcome.js';
import type { SuiGrpcReader } from './grpc.js';
import { readSweepOutcome } from './sweep-outcome.js';
import type { SuiUnsignedSweepPayload } from './transaction.js';

/**
 * Runs the sweep on the current state without signing or sending it. The sender has to hold enough
 * SUI for the gas. Throws when the node cannot be read.
 */
export async function simulateSweep(
  unsigned: UnsignedSweep,
  { call }: Pick<SuiGrpcReader, 'call'>,
): Promise<SweepSimulation> {
  const { transaction } = unsigned.payload as SuiUnsignedSweepPayload;
  try {
    const result = await call((client) =>
      client.simulateTransaction({
        transaction,
        include: { events: true },
        doGasSelection: !transaction.getData().gasData.payment?.length,
      }),
    );
    const { status, events } = result.Transaction ?? result.FailedTransaction;
    return status.success
      ? { ok: true, outcome: readSweepOutcome(unsigned, events) }
      : { ok: false, error: status.error.message };
  } catch (err: unknown) {
    if (err instanceof RpcError) return { ok: false, error: err.message };
    throw err;
  }
}
