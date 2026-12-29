import type { Transaction } from '@mysten/sui/transactions';

export interface SuiUnsignedSweepPayload {
  readonly transaction: Transaction;
  readonly packageId: string;
}
