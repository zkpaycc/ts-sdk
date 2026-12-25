# zkpay-recover

## 2.2.0

### Minor Changes

- 7819c95: `--asset` takes an asset id only when it fits the network. Before, any `slip44` id meant the network's own coin and any EVM namespace meant ERC-20. An unknown or malformed asset now gets an error that lists the symbols of the network.


### Patch Changes

- Updated dependencies [7819c95]
  - @zkpay/core@2.1.0
  - @zkpay/sdk@2.2.0

## 2.1.2

### Patch Changes

- Updated dependencies [580e1ed]
  - @zkpay/sdk@2.1.2

## 2.1.1

### Patch Changes

- Updated dependencies [6d1b451]
  - @zkpay/sdk@2.1.1

## 2.1.0

Not published to npm. 2.1.1 is the first release with these changes.

### Patch Changes

- 7cc6ff4: The EVM, Solana and Sui adapters are now part of `@zkpay/sdk`. Import them from `@zkpay/sdk/evm`, `@zkpay/sdk/solana` and `@zkpay/sdk/sui`, the sweep builders from the `sweep` subpath of each, and the Sui gRPC reader from `@zkpay/sdk/sui/grpc`. `viem`, `@solana/kit` and `@mysten/sui` are optional peer dependencies that only the `sweep` and `grpc` subpaths load.
  
  `@zkpay/family-evm`, `@zkpay/family-solana` and `@zkpay/family-sui` get no more releases. To move, replace `@zkpay/family-<name>` with `@zkpay/sdk/<name>`. The exports are the same, except that the `FAMILY_*_PACKAGE_NAME` constants are gone. Move every import at once: an adapter refuses a `VerifiedAnchor` made by another installed copy of `@zkpay/core`.
- Updated dependencies [ea891c3]
- Updated dependencies [7a512db]
- Updated dependencies [7cc6ff4]
  - @zkpay/core@2.0.2
  - @zkpay/sdk@2.1.0

## 2.0.1

### Patch Changes

- 4580011: Update the bundled registry snapshot with the new Solana devnet and Sui testnet deployments. `solana/1` on devnet is now program `4ArHunTVsxCx2EQuw4nZXJrefKqyB78kASWTiLikNT41`, and `sui/1` on Sui testnet is now Registry `0xde1a7eacbcca75e0f76839f32c2294a7a6cce094fd28332002e99ade26677085`.
  
  Payment IDs that name the earlier Solana devnet program or Sui testnet Registry no longer verify: `checkAnchor` returns `unsupported` with `code-mismatch`. Create new payment IDs for these two testnets. To verify the new ones, use this snapshot with version 2.0.1 of `@zkpay/sdk`, or of `@zkpay/family-solana` and `@zkpay/family-sui`; version 2.0.0 returns `code-mismatch` for them. The EVM deployments did not change.
- 4580011: Support sweeping any token account whose token owner is the deposit. `buildSweep` takes an optional `tokenAccount` per asset and `zkpay-recover sweep` takes `--token-account <addr>`; both still default to the associated token account, and balances still read only that account.
  
  `zkpay-recover sweep` on Solana now reports an asset as swept only when the program logged a `Swept` record for it. Assets without one are listed as `unconfirmed`, with exit code 5 when nothing would be swept and 6 when a landed transaction does not confirm every asset.
  
  Breaking in `@zkpay/family-solana`: the program hash changes, the `depositAta` input of `getSweepTokenInstruction` is now `depositTokenAccount`, and the `deposit-ata-frozen` defer reason is now `deposit-token-account-frozen`. In the generated client, `DeferReason.DepositAtaFrozen` is now `DeferReason.DepositTokenAccountFrozen`, and `ZKPAY_ERROR__WRONG_DEPOSIT_ATA` is now `ZKPAY_ERROR__WRONG_DEPOSIT_TOKEN_ACCOUNT`. `ZKPAY_PROGRAM_ADDRESS`, the default `programAddress` of the instruction builders and `findDepositPda`, is now the devnet program instead of the all-zero address, so pass the program of the payment ID as `buildSweep` does. `buildSweep` throws when `assets` or `assetDetails` lists one asset twice, and `simulateSweep` passes `commitment: 'confirmed'`.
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
