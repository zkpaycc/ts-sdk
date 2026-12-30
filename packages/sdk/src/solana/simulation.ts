import {
  SOLANA_ERROR__INSTRUCTION_ERROR__CUSTOM,
  compileTransaction,
  getBase64EncodedWireTransaction,
  getSolanaErrorFromTransactionError,
  isSolanaError,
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

export async function simulate(
  message: ReturnType<typeof composeTransactionMessage>,
  rpc: SolanaRpcLike,
): Promise<SimulationResult> {
  const { value } = (await rpc.request({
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
  })) as { readonly value: SimulationResult };
  return value;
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
