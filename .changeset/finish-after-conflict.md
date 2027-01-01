---
"zkpay-recover": minor
"@zkpay/sdk": minor
---

- `zkpay-recover sweep` on Sui forwards everything that is left when somebody else swept a part of the payment in the meantime. Before, it forwarded only the largest coin and reported success. Somebody who keeps sweeping small coins cannot hold up the other assets or the larger coins.
- When somebody else forwarded an asset first, `zkpay-recover sweep` reads what is left of it, on every network, instead of ending with `no-record`. On EVM it no longer pays for a transaction that would move nothing.
- `zkpay-recover sweep` names each asset that stays once, with the reason that came first.
- `zkpay-recover sweep --print-unsigned` ends with exit code 6 when an asset stays that no transaction can move. It was 0. On Sui it still prints one transaction at a time, and `remaining` says how many come after it. When nothing is left to forward, it prints `"unsigned": []`.
- `zkpay-recover sweep` ends with exit code 7 when nothing was sent and a balance could not be read. It was 5 when another asset could not be forwarded.
- `pickSuiSweepCoins` takes coins of a single unit only when there are no larger ones. Anyone could change such a coin again and again for free to stop a sweep.
- `isSuiSweepConflict` in `@zkpay/sdk/sui/sweep` says whether a sweep failed because somebody else was faster, with a coin or with the address balance. `simulateSweep` on Sui now reports a `conflict` for the address balance too.
