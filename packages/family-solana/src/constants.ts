export const FAMILY_SOLANA_PACKAGE_NAME = '@zkpay/family-solana' as const;
export const FAMILY_SOLANA_FAMILY = 'solana' as const;
export const FAMILY_SOLANA_SCHEMES = [1] as const;

export const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111' as const;
export const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' as const;
export const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' as const;
export const ASSOCIATED_TOKEN_PROGRAM_ID =
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL' as const;
export const BPF_LOADER_UPGRADEABLE_ID =
  'BPFLoaderUpgradeab1e11111111111111111111111' as const;

/** Domain separation prefix for `solana/1` deposit PDAs (`["zkpay", destination, digest]`). */
export const DEPOSIT_SEED_PREFIX = new TextEncoder().encode('zkpay');

/** Maximum trailing Token-2022 transfer-hook accounts forwarded by `solana/1` (`D-165`). */
export const MAX_HOOK_EXTRAS = 20 as const;

/** Fixed protocol fee rate in basis points (`0.50%` = `1 / 200`, ceil). */
export const FEE_BPS = 50n;

const FEE_DIVISOR = 200n;

/**
 * Computes the `solana/1` protocol fee (`ceil(amount * 50 / 10_000)`) and merchant share.
 * Applies `D-139` zero-merchant rule when `amount <= 1n` (`sweep` is a clean no-op).
 */
export function computeSolanaFee(amount: bigint): {
  readonly fee: bigint;
  readonly merchant: bigint;
} {
  if (amount < 0n) {
    throw new RangeError('Amount must be non-negative');
  }
  if (amount <= 1n) {
    return { fee: 0n, merchant: 0n };
  }
  const fee = amount / FEE_DIVISOR + (amount % FEE_DIVISOR === 0n ? 0n : 1n);
  return { fee, merchant: amount - fee };
}

/**
 * Computes the minimum first native SOL payment (`ceil(R * 200 / 199)`) needed so the
 * merchant leg alone clears rent exemption `R` on an unfunded destination (`D-119`).
 */
export function computeFreshDestinationMinimum(rentExemptZeroBytes: bigint): bigint {
  if (rentExemptZeroBytes <= 0n) {
    return 0n;
  }
  return (rentExemptZeroBytes * 200n + 198n) / 199n;
}
