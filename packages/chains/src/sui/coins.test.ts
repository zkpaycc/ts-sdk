import { describe, expect, it } from 'vitest';
import { pickSuiSweepCoins } from './coins.js';

describe('pickSuiSweepCoins', () => {
  it('takes the 500 largest of 600 coins, the largest first', () => {
    const coins = Array.from({ length: 600 }, (_, index) => ({
      name: `coin ${String(index)}`,
      balance: BigInt((index * 7_919) % 600) * 10n ** 18n,
    }));

    const picked = pickSuiSweepCoins(coins);

    expect(picked.map(({ balance }) => balance / 10n ** 18n)).toEqual(
      Array.from({ length: 500 }, (_, index) => BigInt(599 - index)),
    );
    expect(coins[0]?.name).toBe('coin 0');
  });

  it('takes all coins of a small deposit', () => {
    expect(pickSuiSweepCoins([{ balance: 2n }, { balance: 3n }])).toEqual([
      { balance: 3n },
      { balance: 2n },
    ]);
  });

  it('leaves coins of one unit for the last sweep', () => {
    const coins = [{ balance: 1n }, { balance: 5n }, { balance: 1n }];

    expect(pickSuiSweepCoins(coins)).toEqual([{ balance: 5n }]);
    expect(pickSuiSweepCoins([{ balance: 1n }, { balance: 1n }])).toHaveLength(2);
  });
});
