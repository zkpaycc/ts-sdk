import {
  appendTransactionMessageInstructions,
  createTransactionMessage,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
  type Instruction,
  type TransactionSigner,
} from '@solana/kit';
import type { UnsignedSweep } from '@zkpay/core';

export interface SolanaUnsignedSweepPayload {
  readonly programAddress: Address;
  readonly feePayer: TransactionSigner;
  /** Names the payment in the records that the program writes. */
  readonly digest: Uint8Array;
  readonly instructions: readonly Instruction[];
}

export interface SolanaTransactionLifetime {
  readonly blockhash: Blockhash;
  readonly lastValidBlockHeight: bigint;
}

/** Kit signs and sends this message. The network takes it only until the blockhash expires. */
export function toTransactionMessage(
  { payload }: UnsignedSweep,
  lifetime: SolanaTransactionLifetime,
) {
  const { feePayer, instructions } = payload as SolanaUnsignedSweepPayload;
  return pipe(
    createTransactionMessage({ version: 0 }),
    (message) => setTransactionMessageFeePayerSigner(feePayer, message),
    (message) => setTransactionMessageLifetimeUsingBlockhash(lifetime, message),
    (message) => appendTransactionMessageInstructions(instructions, message),
  );
}
