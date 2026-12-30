import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
  type Instruction,
  type TransactionSigner,
} from '@solana/kit';
import type { UnsignedSweep } from '@zkpay/core';
import { SYSTEM_PROGRAM_ID } from './programs.js';

export interface SolanaUnsignedSweepPayload {
  readonly programAddress: Address;
  readonly feePayer: TransactionSigner;
  readonly digest: Uint8Array;
  readonly instructions: readonly Instruction[];
}

export interface SolanaTransactionLifetime {
  readonly blockhash: Blockhash;
  readonly lastValidBlockHeight: bigint;
}

/** For measuring and simulating. The node puts a recent blockhash in its place. */
export const ANY_LIFETIME: SolanaTransactionLifetime = {
  blockhash: SYSTEM_PROGRAM_ID as string as Blockhash,
  lastValidBlockHeight: 0n,
};

export function composeTransactionMessage(
  { feePayer, instructions }: Pick<SolanaUnsignedSweepPayload, 'feePayer' | 'instructions'>,
  lifetime: SolanaTransactionLifetime,
) {
  return pipe(
    createTransactionMessage({ version: 0 }),
    (message) => setTransactionMessageFeePayerSigner(feePayer, message),
    (message) => setTransactionMessageLifetimeUsingBlockhash(lifetime, message),
    (message) => appendTransactionMessageInstructions(instructions, message),
  );
}

export function toTransactionMessage(
  { payload }: UnsignedSweep,
  lifetime: SolanaTransactionLifetime,
) {
  return composeTransactionMessage(payload as SolanaUnsignedSweepPayload, lifetime);
}

export function toSimulationRequest(message: ReturnType<typeof composeTransactionMessage>) {
  return {
    method: 'simulateTransaction',
    params: [
      getBase64EncodedWireTransaction(compileTransaction(message)),
      {
        commitment: 'confirmed',
        encoding: 'base64',
        sigVerify: false,
        replaceRecentBlockhash: true,
      },
    ],
  };
}
