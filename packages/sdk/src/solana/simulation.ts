import {
  compileTransaction,
  getBase64EncodedWireTransaction,
  getSolanaErrorFromTransactionError,
} from '@solana/kit';
import type { composeTransactionMessage } from './transaction.js';

export interface SolanaRpcLike {
  request(args: { readonly method: string; readonly params?: readonly unknown[] }): Promise<unknown>;
}

export interface SimulationResult {
  readonly err: string | Readonly<Record<string, unknown>> | null;
  readonly logs: readonly string[] | null;
  readonly unitsConsumed?: number;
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

export function describeFailure({ err, logs }: SimulationResult): string {
  const { message } = getSolanaErrorFromTransactionError(err ?? '');
  const failure = logs?.findLast((line) => line.includes(' failed: '));
  return failure === undefined ? message : `${message} (${failure})`;
}
