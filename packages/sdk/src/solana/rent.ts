/**
 * The smallest first payment of SOL to a destination that does not exist yet: 99.5 % of it has to
 * reach the rent minimum of an empty account.
 */
export function computeFreshDestinationMinimum(rentMinimum: bigint): bigint {
  return rentMinimum <= 0n ? 0n : (rentMinimum * 200n + 198n) / 199n;
}
