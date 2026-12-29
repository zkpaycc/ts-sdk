const FEE_DIVISOR = 200n;

/** Rounds the 0.5% fee up. A contract leaves an amount of 0 or 1 in the deposit. */
export function computeFee(amount: bigint): { readonly merchant: bigint; readonly fee: bigint } {
  if (amount < 0n) throw new RangeError('Amount must be non-negative');
  if (amount <= 1n) return { merchant: 0n, fee: 0n };
  const fee = (amount + FEE_DIVISOR - 1n) / FEE_DIVISOR;
  return { merchant: amount - fee, fee };
}
