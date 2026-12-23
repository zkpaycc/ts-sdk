---
'@zkpay/core': major
'@zkpay/family-sui': major
'@zkpay/sdk': minor
'zkpay-recover': patch
---

Support the `sui/1` package whose `Registry` stores its treasury. `checkAnchor` verifies a Registry only when its treasury is the scheme treasury, and leaves the anchor unchecked when the treasury cannot be read. `anchorFromRegistry` refuses a `sui/1` deployment that names another treasury. `buildCreateRegistryTx` creates the Registry after `buildImmutablePublishTx`, which no longer does. The gRPC reader now throws when a read fails instead of reporting the object as missing.

`checkAnchor` verifies a `sui/1` package only when its publish transaction is exactly the publish and `0x2::package::make_immutable`, as `buildImmutablePublishTx` builds it. Any other publish is `not-immutable`, and a publish transaction that cannot be read leaves the anchor unchecked. `SuiPackageInfo.upgradeCapId` is replaced by the required `immutable`.

A custom `SuiReader` must return the raw Move bytes of the Registry as `content.contents` from `getObject`, or the anchor stays unchecked. Its `getPackage` must set `immutable` to `true` only when the publish transaction proves it, and throw when it cannot read that transaction.
