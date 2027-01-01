---
'@zkpay/registry': minor
'@zkpay/sdk': minor
---

`createPayment` takes an `idempotencyKey`, so a call that failed can be made again without creating a second payment. When `createPayment` ends without a clear answer, the error names the `idempotencyKey` of the call, or the `paymentId` without an `apiKey`. A busy API (429 or 5xx) gives a `ZkpayApiError` with its `code` and `status` for that too, where payments without an `apiKey` used to get a `TransportError`. `getOrCreateChannel` is sent again after a network error, passes the API's warnings to your `logger`, and refuses a channel that doesn't name your `referenceId`. A payment with a price expiry you didn't ask for, or with another `kind` or `referenceId` than the one you did, is refused.

`readDeposit` refuses a network whose finality rule it doesn't know, where it used to count the newest block. `createEip155Reader` takes one `finality` option instead of `blockTag` and `blockDepth`, the same one that `adapter.createReader` has. It and `createSolanaRpcReader` refuse an option that they don't have, and a finality that Solana has no name for is read as `finalized`. `parseAssetAmount` and `formatAssetAmount` throw `SdkConfigError` for an unknown asset and list the ones the network has. `@zkpay/registry` exports `bundledRegistry`, the client for the registry it ships with.
