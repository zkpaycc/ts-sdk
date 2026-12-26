import { TransactionError } from '@mysten/sui/client';
import type { Keypair } from '@mysten/sui/cryptography';
import { TransactionDataBuilder } from '@mysten/sui/transactions';
import type { SweepOutcome, UnsignedSweep } from '@zkpay/core';
import type { SuiGrpcReader } from '@zkpay/sdk/sui/grpc';
import { readSweepOutcome, type SuiUnsignedSweepPayload } from '@zkpay/sdk/sui/sweep';
import type { SignedTransaction, TransactionStatus } from '../../broadcast.js';

type Call = SuiGrpcReader['call'];

const WAIT_MS = 60_000;

/** Picks the coin that pays for the gas, and the gas budget. */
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
      : { state: 'failed', reason: status.error.message };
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
  const bytes = await buildBytes(sweep, call);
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
