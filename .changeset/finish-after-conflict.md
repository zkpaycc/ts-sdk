---
"zkpay-recover": minor
"@zkpay/sdk": minor
---

- `zkpay-recover sweep` on Sui forwards everything that is left when somebody else swept a coin of the payment in the meantime. Before, it forwarded only the largest coin and reported success.
- When somebody else forwarded an asset first, `zkpay-recover sweep` reads what is left of it, on every network, instead of ending with `no-record`.
- `zkpay-recover sweep` ends with exit code 7 when nothing was sent and a balance could not be read. It was 5 when another asset could not be forwarded.
- `pickSuiSweepCoins` takes coins of a single unit only when there are no larger ones. Anyone could change such a coin again and again for free to stop a sweep.
