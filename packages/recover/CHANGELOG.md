# zkpay-recover

## 2.13.0

### Minor Changes

- Updated bundled `@zkpay/core`, `@zkpay/registry`, and `@zkpay/sdk` for `sui/1` multi-registry `Root` verification.

## 2.12.0

### Minor Changes

- 190b24a: - `zkpay-recover sweep` on Sui forwards everything that is left when somebody else swept a part of the payment in the meantime. Before, it forwarded only the largest coin and reported success. Somebody who keeps sweeping small coins cannot hold up the other assets or the larger coins.
  - When somebody else forwarded an asset first, `zkpay-recover sweep` reads what is left of it, on every network, instead of ending with `no-record`. On EVM it no longer pays for a transaction that would move nothing.
  - `zkpay-recover sweep` names each asset that stays once, with the reason that came first.
  - `zkpay-recover sweep --print-unsigned` ends with exit code 6 when an asset stays that no transaction can move. It was 0. On Sui it still prints one transaction at a time, and `remaining` says how many come after it. When nothing is left to forward, it prints `"unsigned": []`.
  - `zkpay-recover sweep` ends with exit code 7 when nothing was sent and a balance could not be read. It was 5 when another asset could not be forwarded.
  - `pickSuiSweepCoins` takes coins of a single unit only when there are no larger ones. Anyone could change such a coin again and again for free to stop a sweep.
  - `isSuiSweepConflict` in `@zkpay/sdk/sui/sweep` says whether a sweep failed because somebody else was faster, with a coin or with the address balance. `simulateSweep` on Sui now reports a `conflict` for the address balance too.

### Patch Changes

- Updated dependencies [190b24a]
- Updated dependencies [256666b]
- Updated dependencies [f758049]
- Updated dependencies [fddcc18]
- Updated dependencies [6583714]
- Updated dependencies [044c6b2]
  - @zkpay/sdk@2.12.0
  - @zkpay/core@2.12.0
  - @zkpay/registry@2.12.0

## 2.11.0

### Minor Changes

- The packages use a new zkpay contract on Sui testnet, `0xc5917c590dc622e957c1f83c6e888c81be8822aa5111312d7d460eb07f8e1788`. The fees stay in the contract, so the issuer of a coin can't stop a payment to a merchant by blocking the address that gets them.
  
  - Earlier versions don't work with this contract, and this version refuses Sui payments that were made for the one before. Update all five packages together and make new payments.
  - Every payment that goes straight to the contract now changes its shared `Registry`. When too many of them arrive at the same moment, Sui cancels some. That costs only gas and moves no money: pay again, or send the coins to the payment address, which has no such limit.

### Patch Changes

- Updated dependencies
  - @zkpay/core@2.11.0
  - @zkpay/registry@2.11.0
  - @zkpay/sdk@2.11.0

## 2.10.0

### Minor Changes

- Recover from Sui coin-version churn and deleted-coin conflicts (`SWP-19`):
  - Detect both `MoveAbort(3)` (`0x2::transfer`) and stale `Receiving` ref errors (`isSuiReceiveRefConflict`) across simulation, signing (`ReceiveConflictError`), and execution status.
  - Re-list fresh `AddressOwner` coins and `addressBalance` via `retryAfterConflict` and retry with only the largest coin `> 1n` (up to 3 retries) without failing the sweep.

### Patch Changes

- Updated dependencies
  - @zkpay/sdk@2.10.0
  - @zkpay/core@2.10.0
  - @zkpay/registry@2.10.0

## 2.9.0

### Minor Changes

- The packages use the new zkpay contracts on the testnets:
  
  | Network | Contract |
  | --- | --- |
  | Sepolia, Base Sepolia, BNB testnet | `0xcE00271F04389E6A20b228Fb740EE9d5c7f45EB0` |
  | Solana devnet | `5aWmXKYqdefpqHNAjMrg4pSJVrMP85ikTDQvE4xE4PNq` |
  | Sui testnet | `0x4f25506780b22ca4b606a11bd32e787de3f49a99403f71af7f6c86e6400c0f51` |
  
  - This version refuses payments that were made for the earlier test contracts. `zkpay-recover@2.8.0` still sweeps them.
  - Older versions still use the earlier contracts, so on these networks their `createPayment` fails with `unsupported_anchor`, or with a `DestinationMismatchError` if you set an `apiKey`. Update if you use one of them.

### Patch Changes

- 38b622c: Export `SOLANA_MAX_SUPPORTED_TRANSACTION_VERSION` (`1`) from `@zkpay/sdk/solana`, pass it from `zkpay-recover` on Solana `getTransaction` reads, and retry when `getTransaction` returns `meta: null`.
- Updated dependencies
  - @zkpay/sdk@2.9.0
  - @zkpay/core@2.9.0
  - @zkpay/registry@2.9.0

## 2.4.0

### Patch Changes

- Updated dependencies
  - @zkpay/core@2.4.0
  - @zkpay/registry@2.4.0
  - @zkpay/sdk@2.4.0

## 2.3.0

### Minor Changes

- b003e69: EVM payments use the new zkpay contract, `0xBcf93629b2617D5Cc2c624Fe33Faf71AD27a4676`, on Sepolia, Base Sepolia and BNB testnet.
  
  - This version refuses payments that were made for the old contract, `0x7226662bFF074F0E23B1af96D2c9f101921d3CA6`. `zkpay-recover@2.2.0` still sweeps them.
  - A sweep that runs out of gas reverts, so it pays both the merchant and the fee, or nothing. The error is `RanOutOfGas` when the code of the merchant's wallet or of the token used up the gas.
- 0564f61: `sweep` counts an asset as swept only when the zkpay contract recorded that it forwarded the money, on every network. A transaction can succeed and still move nothing, for example when the merchant's address refuses the coin.
  
  - The JSON of `sweep` is the same on every network: `assets` holds what was swept, `unconfirmed` holds each other asset with its `reason`, and `txHashes` lists every transaction. `txHash` is gone.
  - The tool compares the network of the RPC with the expected one before anything else, and signs nothing when they differ.
  - It prints the hash of a transaction before it sends it, and sends the same signed transaction again when the RPC does not answer.
  - An unreadable balance is reported as unreadable, not as 0.
  - The exit codes 5 (the dry run shows that nothing would be swept) and 6 (a transaction did not forward every asset) now mean the same on every network. 3 is also for an RPC of another network, and 7 is new: the chain could not be read, so nothing was sent.
  - `--print-unsigned` prints one object per transaction in `unsigned`. On Solana and Sui it needs `--sender`.
  - `--asset` takes no `token-2022:` prefix, because the tool asks the chain for the program of a mint.
  - On EVM networks the dry run gets no more gas than a transaction can have, and the gas limit covers the transfer to the merchant even when the RPC's estimate does not.
  - An option that a command does not use is an error.
  - On Sui, a deposit with more than 500 coin objects takes several transactions, and the tool sends them one after another.
  - The package has only the command and nothing to import.

### Patch Changes

- b003e69: Update bundled registry snapshot to registry-v0.1.0-next.4 (`67c4db5fb3a2cb1b372a3e70d7332f40c5ff6d76968b6e587e6066041ca116ff`).
- Updated dependencies [b003e69]
- Updated dependencies [0564f61]
- Updated dependencies [b003e69]
- Updated dependencies [b003e69]
- Updated dependencies [0564f61]
- Updated dependencies [0564f61]
  - @zkpay/registry@2.1.0
  - @zkpay/sdk@2.3.0
  - @zkpay/core@2.2.0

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
