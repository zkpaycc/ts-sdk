import type { JsonRpcClient } from '../rpc-client.js';

/** What is left after the 0.5% fee has to reach the rent minimum of the new account. */
export function computeFreshDestinationMinimum(rentMinimum: bigint): bigint {
  return rentMinimum <= 0n ? 0n : (rentMinimum * 200n + 198n) / 199n;
}

export async function readSolanaRentExemption(
  reader: Pick<JsonRpcClient, 'request'>,
  dataLength = 0,
): Promise<bigint> {
  if (!Number.isInteger(dataLength) || dataLength < 0) {
    throw new RangeError('dataLength must be a non-negative integer');
  }
  const lamports = await reader.request({
    method: 'getMinimumBalanceForRentExemption',
    params: [dataLength],
  });
  return BigInt(lamports as number | bigint | string);
}
