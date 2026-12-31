/** One command of a transaction takes at most 512 arguments. */
const MOST_COINS = 500;

/**
 * A deposit with more coins needs another sweep for the rest. It leaves out the coins of one unit:
 * the contract hands them back, so a stranger could change them again and again to stop every sweep.
 */
export function pickSuiSweepCoins<Coin extends { readonly balance: bigint }>(
  coins: readonly Coin[],
): readonly Coin[] {
  return coins
    .filter(({ balance }) => balance > 1n)
    .toSorted((a, b) => Number(b.balance > a.balance) - Number(b.balance < a.balance))
    .slice(0, MOST_COINS);
}
