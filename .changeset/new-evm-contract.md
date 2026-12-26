---
'@zkpay/registry': minor
'@zkpay/sdk': minor
'zkpay-recover': minor
---

EVM payments use the new zkpay contract, `0xBcf93629b2617D5Cc2c624Fe33Faf71AD27a4676`, on Sepolia, Base Sepolia and BNB testnet.

- This version refuses payments that were made for the old contract, `0x7226662bFF074F0E23B1af96D2c9f101921d3CA6`: `getPayment` throws a `DestinationMismatchError`, and `listPayments` puts them in `unverified`. `zkpay-recover@2.2.0` still sweeps them.
- Older versions still make payments for the old contract, and the API refuses those with `unsupported_anchor`. So update if you use one of these networks.
- A sweep that runs out of gas reverts, so it pays both the merchant and the fee, or nothing. The error is `RanOutOfGas` when the code of the merchant's wallet or of the token used up the gas. `FeeGasTooLow` is gone.
- In `ZKPAY_DEPOSIT_FACTORY_ABI`, each item of `sweepMany` has a `gasLimit`.
- `schemeConstants()` from `@zkpay/sdk/evm` has no `feeGas` and no `feeOverhead`, because the contract keeps no gas back any more.
