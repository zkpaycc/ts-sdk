---
'@zkpay/core': minor
'@zkpay/sdk': minor
---

`checkDestination` and an anonymous `createPayment` with your own RPC refuse an ERC-20 or ERC-721 contract with the new code `destination_is_token`. WETH, for example, takes the network's coin, so it used to pass, and nobody could have got the payments to it back.
