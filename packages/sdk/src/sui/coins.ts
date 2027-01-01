/** One command of a transaction takes at most 512 arguments. */
const MOST_COINS = 500;

/**
 * A deposit with more coins needs another sweep for the rest. Coins of one unit come last: the
 * contract hands back one that is swept alone, so anyone could change it again and again for free to
 * stop the sweep of the larger ones.
 */
export function pickSuiSweepCoins<Coin extends { readonly balance: bigint }>(
  coins: readonly Coin[],
): readonly Coin[] {
  const larger = coins.filter(({ balance }) => balance > 1n);
  return (larger.length > 0 ? larger : coins)
    .toSorted((a, b) => Number(b.balance > a.balance) - Number(b.balance < a.balance))
    .slice(0, MOST_COINS);
}
