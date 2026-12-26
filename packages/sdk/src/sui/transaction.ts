import type { Transaction } from '@mysten/sui/transactions';

export interface SuiUnsignedSweepPayload {
  /** Without gas. Building it with a client fills that in. */
  readonly transaction: Transaction;
  readonly packageId: string;
}
