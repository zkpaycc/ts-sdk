import {
  SOLANA_ERROR__INSTRUCTION_ERROR__CUSTOM,
  compileTransaction,
  getBase64EncodedWireTransaction,
  getSolanaErrorFromTransactionError,
  isSolanaError,
  type Transaction,
} from '@solana/kit';
import type { SolanaRpcLike } from './rpc.js';
import type { composeTransactionMessage } from './transaction.js';

export type TransactionError = string | Readonly<Record<string, unknown>>;

export interface SimulationResult {
  readonly err: TransactionError | null;
  readonly logs: readonly string[] | null;
  /** A `bigint` from a client of Kit. Not every node counts. */
  readonly unitsConsumed?: number | bigint | null;
}

async function requestSimulation(
  rpc: SolanaRpcLike,
  transaction: Transaction,
  options: {
    readonly sigVerify: boolean;
    readonly replaceRecentBlockhash: boolean;
    readonly minContextSlot?: number;
  },
): Promise<SimulationResult> {
  const { value } = (await rpc.request({
    method: 'simulateTransaction',
    params: [
      getBase64EncodedWireTransaction(transaction),
      { commitment: 'confirmed', encoding: 'base64', ...options },
    ],
  })) as { readonly value: SimulationResult };
  return value;
}

/** Needs no signature, and takes any lifetime. */
export async function simulate(
  message: ReturnType<typeof composeTransactionMessage>,
  rpc: SolanaRpcLike,
): Promise<SimulationResult> {
  const transaction = compileTransaction(message);
  return requestSimulation(rpc, transaction, { sigVerify: false, replaceRecentBlockhash: true });
}

/** Tries the transaction exactly as it goes out. A node that has not reached the slot answers with an error. */
export async function simulateSigned(
  transaction: Transaction,
  rpc: SolanaRpcLike,
  slot: bigint | undefined,
): Promise<SimulationResult> {
  return requestSimulation(rpc, transaction, {
    sigVerify: true,
    replaceRecentBlockhash: false,
    ...(slot === undefined ? {} : { minContextSlot: Number(slot) }),
  });
}

/** The code with which a program refused its instruction. */
export function programErrorOf(err: TransactionError): number | undefined {
  const error = getSolanaErrorFromTransactionError(err);
  return isSolanaError(error, SOLANA_ERROR__INSTRUCTION_ERROR__CUSTOM)
    ? error.context.code
    : undefined;
}

/** The first line, because the failure of that program ended all the others. */
export function findFailure({ logs }: SimulationResult): string | undefined {
  return logs?.find((line) => line.includes(' failed: '));
}
