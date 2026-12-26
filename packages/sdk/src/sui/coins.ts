/** One command of a transaction takes at most 512 arguments. */
const MOST_COINS = 500;

/**
 * The coin objects that one sweep can take: the 500 largest. A deposit with more of them needs
 * another sweep for the rest.
 */
export function pickSuiSweepCoins<Coin extends { readonly balance: bigint }>(
  coins: readonly Coin[],
): readonly Coin[] {
  return coins
    .toSorted((a, b) => Number(b.balance > a.balance) - Number(b.balance < a.balance))
    .slice(0, MOST_COINS);
}
