/** What is left after the 0.5% fee has to reach the rent minimum of the new account. */
export function computeFreshDestinationMinimum(rentMinimum: bigint): bigint {
  return rentMinimum <= 0n ? 0n : (rentMinimum * 200n + 198n) / 199n;
}
