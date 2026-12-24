# @zkpay/sdk

## 2.1.2

### Patch Changes

- 580e1ed: Update the API types to the current zkpay API. Transfers no longer have `confirmations` and `confirmations_required`, and payments are never `confirming`. To show how many blocks confirm a transfer, count from its `block_number`.

## 2.1.1

### Patch Changes

- 6d1b451: The EVM, Solana and Sui readers share one HTTP client. RPC errors now read the same on every chain: `HTTP 401 from <origin>`, `JSON-RPC error <code> from <origin>: <message>` and `No answer from <origin>: <reason>`.

## 2.1.0

Not published to npm. 2.1.1 is the first release with these changes.

### Minor Changes

- 7cc6ff4: The EVM, Solana and Sui adapters are now part of `@zkpay/sdk`. Import them from `@zkpay/sdk/evm`, `@zkpay/sdk/solana` and `@zkpay/sdk/sui`, the sweep builders from the `sweep` subpath of each, and the Sui gRPC reader from `@zkpay/sdk/sui/grpc`. `viem`, `@solana/kit` and `@mysten/sui` are optional peer dependencies that only the `sweep` and `grpc` subpaths load.
  
  `@zkpay/family-evm`, `@zkpay/family-solana` and `@zkpay/family-sui` get no more releases. To move, replace `@zkpay/family-<name>` with `@zkpay/sdk/<name>`. The exports are the same, except that the `FAMILY_*_PACKAGE_NAME` constants are gone. Move every import at once: an adapter refuses a `VerifiedAnchor` made by another installed copy of `@zkpay/core`.

### Patch Changes

- 7a512db: Update the API types to the current zkpay API. `POST /v2/payments/{id}/prefund` and the merchant alert email are gone, because the API no longer has them. zkpay does not open a deposit's token account for the payer; the payer's transaction does. Each payment listed in a forward has `fee_amount` and `merchant_amount`.
- Updated dependencies [ea891c3]
  - @zkpay/core@2.0.2

## 2.0.1

### Patch Changes

- 4580011: Reader errors name only the origin of the RPC URL, without its path and query. The EVM, Solana and Sui readers check every URL when they are created and throw a `RangeError` for one that `fetch` cannot request: one that is not `http://` or `https://`, or that has a username or password. A relative URL still works where there is a page to resolve it against.
  
  Upgrade the `@zkpay` packages together. A family package refuses a `VerifiedAnchor` made by another installed copy of `@zkpay/core`.
- 4580011: Update the bundled registry snapshot with the new Solana devnet and Sui testnet deployments. `solana/1` on devnet is now program `4ArHunTVsxCx2EQuw4nZXJrefKqyB78kASWTiLikNT41`, and `sui/1` on Sui testnet is now Registry `0xde1a7eacbcca75e0f76839f32c2294a7a6cce094fd28332002e99ade26677085`.
  
  Payment IDs that name the earlier Solana devnet program or Sui testnet Registry no longer verify: `checkAnchor` returns `unsupported` with `code-mismatch`. Create new payment IDs for these two testnets. To verify the new ones, use this snapshot with version 2.0.1 of `@zkpay/sdk`, or of `@zkpay/family-solana` and `@zkpay/family-sui`; version 2.0.0 returns `code-mismatch` for them. The EVM deployments did not change.
- 4580011: Support the `sui/1` package whose `Registry` stores its treasury. `checkAnchor` verifies a Registry only when its treasury is the scheme treasury, and leaves the anchor unchecked when the treasury cannot be read. `anchorFromRegistry` refuses a `sui/1` deployment that names another treasury. `buildCreateRegistryTx` creates the Registry after `buildImmutablePublishTx`, which no longer does. `checkAnchor` adds the error as `cause` when it returns `reader-failed` for a Sui ID.
  
  Both Sui readers report an object as missing only when the server says so for that object. Any other failure throws, including an HTTP 404 from the endpoint, so `checkAnchor` and `checkDestination` return `unchecked`.
  
  `checkAnchor` verifies a `sui/1` package only when its publish transaction is exactly the publish and `0x2::package::make_immutable`, as `buildImmutablePublishTx` builds it. Any other publish is `not-immutable`, and a publish transaction that cannot be read leaves the anchor unchecked. `SuiPackageInfo.upgradeCapId` is replaced by the required `immutable`.
  
  Fullnodes prune old transactions, so `createSuiGrpcReader` takes a `historyUrl`: a Sui GraphQL URL that it asks for the publish transaction when the gRPC endpoint cannot return it, for example because it pruned it. The reader checks the answer against the transaction digest from the gRPC endpoint.
  
  `zkpay-recover` sets it from the new `--history-rpc <graphql-url>` option, or else from the public Sui GraphQL URL of the network, so Sui payment IDs can be recovered through public fullnodes after the publish transaction is pruned. A failed anchor check now prints the cause. `sweep` refuses a Sui GraphQL `--rpc` with a clear message, and the public Sui suggestions list only gRPC URLs. `--rpc` and `--history-rpc` must be `http://` or `https://` URLs without a username or password.
  
  This breaks `@zkpay/sdk` callers that pass their own Sui reader written for 2.0.0. A custom `SuiReader` must return the raw Move bytes of the Registry as `content.contents` from `getObject`, or the anchor stays unchecked. Its `getPackage` must set `immutable` to `true` only when the publish transaction proves it, and throw when it cannot read that transaction.
- Updated dependencies [4580011]
- Updated dependencies [4580011]
- Updated dependencies [4580011]
- Updated dependencies [4580011]
  - @zkpay/core@2.0.1
  - @zkpay/family-evm@2.0.1
  - @zkpay/family-solana@2.0.1
  - @zkpay/family-sui@2.0.1
  - @zkpay/registry@2.0.1
