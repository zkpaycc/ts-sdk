---
"zkpay-recover": minor
"@zkpay/sdk": minor
---

- `zkpay-recover sweep` on Sui forwards everything that is left when somebody else swept a coin of the payment in the meantime. Before, it forwarded only the largest coin and reported success.
- `pickSuiSweepCoins` leaves out coins of a single unit. The contract hands those back, so anyone could change them to stop a sweep.
