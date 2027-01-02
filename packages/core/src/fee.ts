export const PROTOCOL_FEE_BPS = 50n;
export const PROTOCOL_FEE_BPS_DENOMINATOR = 10_000n;

export interface ProtocolFeeSplit {
  readonly merchant: bigint;
  readonly fee: bigint;
}

/**
 * The 0.5% protocol fee shared by every scheme, rounded up. Amounts of 0 or 1 stay in the deposit
 * because nothing would remain for the merchant.
 */
export function computeProtocolFee(amount: bigint): ProtocolFeeSplit {
  if (amount < 0n) throw new RangeError('Amount must be non-negative');
  if (amount <= 1n) return { merchant: 0n, fee: 0n };
  const fee = (amount * PROTOCOL_FEE_BPS + PROTOCOL_FEE_BPS_DENOMINATOR - 1n) / PROTOCOL_FEE_BPS_DENOMINATOR;
  return { merchant: amount - fee, fee };
}

/** Lowest confirmed total that still counts as paid under `toleranceBps` (matches backend). */
export function toleranceFloor(amount: bigint, toleranceBps: number): bigint {
  if (amount < 0n) throw new RangeError('Amount must be non-negative');
  if (!Number.isInteger(toleranceBps) || toleranceBps < 0 || toleranceBps > 10_000) {
    throw new RangeError('toleranceBps must be an integer between 0 and 10000');
  }
  return amount - (amount * BigInt(toleranceBps)) / PROTOCOL_FEE_BPS_DENOMINATOR;
}
