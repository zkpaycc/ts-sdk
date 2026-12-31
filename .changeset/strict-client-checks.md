---
'@zkpay/registry': minor
'@zkpay/sdk': minor
---

`createPayment` takes an `idempotencyKey`, so a call that failed can be made again without creating a second payment. `getOrCreateChannel` is sent again after a network error, passes the API's warnings to your `logger`, and refuses a channel that doesn't name your `referenceId`. A payment with a price expiry or a `kind` you didn't ask for is refused.

The client refuses a network whose finality rule it doesn't know, where it used to count the newest block. `createEip155Reader` takes one `finality` option instead of `blockTag` and `blockDepth`. `parseAssetAmount` and `formatAssetAmount` throw `SdkConfigError` for an unknown asset and list the ones the network has. `@zkpay/registry` exports `bundledRegistry`, the client for the registry it ships with.
