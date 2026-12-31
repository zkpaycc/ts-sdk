import { SimulationError, TransactionError } from '@mysten/sui/client';
import type { Keypair } from '@mysten/sui/cryptography';
import { TransactionDataBuilder } from '@mysten/sui/transactions';
import type { SweepOutcome, UnsignedSweep } from '@zkpay/core';
import type { SuiGrpcReader } from '@zkpay/sdk/sui/grpc';
import {
  isSuiReceiveAbort,
  isSuiReceiveRefConflict,
  readSweepOutcome,
  type SuiUnsignedSweepPayload,
} from '@zkpay/sdk/sui/sweep';
import type { SignedTransaction, TransactionStatus } from '../../broadcast.js';
import { messageOf } from '../../errors.js';

export class ReceiveConflictError extends Error {
  override readonly name = 'ReceiveConflictError';
}

type Call = SuiGrpcReader['call'];

const WAIT_MS = 60_000;

function buildBytes({ payload }: UnsignedSweep, call: Call): Promise<Uint8Array> {
  const { transaction } = payload as SuiUnsignedSweepPayload;
  return call((client) => transaction.build({ client }));
}

export async function exportSweep(
  sweep: UnsignedSweep,
  { call }: Pick<SuiGrpcReader, 'call'>,
): Promise<string> {
  return Buffer.from(await buildBytes(sweep, call)).toString('base64');
}

async function readStatus(
  digest: string,
  sweep: UnsignedSweep,
  call: Call,
): Promise<TransactionStatus<SweepOutcome>> {
  try {
    const result = await call((client) =>
      client.getTransaction({ digest, include: { effects: true, events: true } }),
    );
    const { status, events } = result.Transaction ?? result.FailedTransaction;
    return status.success
      ? { state: 'landed', result: readSweepOutcome(sweep, events) }
      : {
          state: 'failed',
          reason: status.error.message,
          ...(isSuiReceiveAbort(status.error) ? { conflict: true } : {}),
        };
  } catch (err: unknown) {
    if (err instanceof TransactionError) return { state: 'unknown' };
    throw err;
  }
}

export async function signSweep(
  sweep: UnsignedSweep,
  keypair: Keypair,
  { call }: Pick<SuiGrpcReader, 'call'>,
): Promise<SignedTransaction<SweepOutcome>> {
  const { transaction } = sweep.payload as SuiUnsignedSweepPayload;
  let bytes: Uint8Array;
  try {
    bytes = await buildBytes(sweep, call);
  } catch (err: unknown) {
    if (
      (err instanceof SimulationError && isSuiReceiveAbort(err.executionError)) ||
      isSuiReceiveRefConflict(err, transaction)
    ) {
      throw new ReceiveConflictError(messageOf(err), { cause: err });
    }
    throw err;
  }
  const { signature } = await keypair.signTransaction(bytes);
  const id = TransactionDataBuilder.getDigestFromBytes(bytes);
  return {
    id,
    waitMs: WAIT_MS,
    send: async () => {
      await call((client) =>
        client.executeTransaction({ transaction: bytes, signatures: [signature] }),
      );
    },
    readStatus: () => readStatus(id, sweep, call),
  };
}
