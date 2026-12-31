---
'@zkpay/core': minor
'@zkpay/sdk': minor
---

`checkDestination` and an anonymous `createPayment` with your own RPC refuse the address of an EVM token with the new code `destination_is_token`. A token such as WETH takes the network's coin, so it used to pass, and every payment to it would have been lost.
