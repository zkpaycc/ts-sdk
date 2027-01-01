# @zkpay/registry

## 2.13.0

### Minor Changes

- Sync `registry-v0.1.0-next.10` (`4cce548ba5f84fa2d2e28bcd781b598fb37c3feb`) with `sui/1` multi-registry `rootId` and `registries` fields on Sui Testnet, and export `activeAnchors`.

## 2.12.0

### Minor Changes

- 044c6b2: `createPayment` takes an `idempotencyKey`, so a call that failed can be made again without creating a second payment. When `createPayment` ends without a clear answer, the error names the `idempotencyKey` of the call, or the `paymentId` without an `apiKey`. A busy API (429 or 5xx) gives a `ZkpayApiError` with its `code` and `status` for that too, where payments without an `apiKey` used to get a `TransportError`. `getOrCreateChannel` is sent again after a network error, passes the API's warnings to your `logger`, and refuses a channel that doesn't name your `referenceId`. A payment with a price expiry you didn't ask for, or with another `kind` or `referenceId` than the one you did, is refused.
  
  `readDeposit` refuses a network whose finality rule it doesn't know, where it used to count the newest block. `createEip155Reader` takes one `finality` option instead of `blockTag` and `blockDepth`, the same one that `adapter.createReader` has. It and `createSolanaRpcReader` refuse an option that they don't have, and a finality that Solana has no name for is read as `finalized`. `parseAssetAmount` and `formatAssetAmount` throw `SdkConfigError` for an unknown asset and list the ones the network has. `@zkpay/registry` exports `bundledRegistry`, the client for the registry it ships with.

## 2.11.0

### Minor Changes

- The packages use a new zkpay contract on Sui testnet, `0xc5917c590dc622e957c1f83c6e888c81be8822aa5111312d7d460eb07f8e1788`. The fees stay in the contract, so the issuer of a coin can't stop a payment to a merchant by blocking the address that gets them.
  
  - Earlier versions don't work with this contract, and this version refuses Sui payments that were made for the one before. Update all five packages together and make new payments.
  - Every payment that goes straight to the contract now changes its shared `Registry`. When too many of them arrive at the same moment, Sui cancels some. That costs only gas and moves no money: pay again, or send the coins to the payment address, which has no such limit.
- `SchemeDeployment.treasury` is optional, because a Sui contract has none.
- Every `Network` has a `slug`. `Network.launchable`, `Network.traceApi`, `Asset.logo` and `Asset.costInputs` are gone, because nothing read them.

## 2.10.0

### Minor Changes

- Synchronized release with `@zkpay/sdk` and `zkpay-recover` for Sui party-object exclusion and receive-conflict recovery (`SWP-19`).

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

## 2.4.0

### Minor Changes

- Add shared atomic pay-and-sweep helpers (`@zkpay/sdk/pay`, `@zkpay/sdk/evm/pay`, `@zkpay/sdk/solana/pay`, `@zkpay/sdk/sui/pay`), Sui package linkage verification (`SuiPackageInfo.linkage`), and update the bundled registry snapshot (`registry-v0.1.0-next.5`) and scheme artifacts for the live testnet deployments across Sepolia, Base Sepolia, BNB Testnet, Solana Devnet, and Sui Testnet.

## 2.1.0

### Minor Changes

- b003e69: EVM payments use the new zkpay contract, `0xBcf93629b2617D5Cc2c624Fe33Faf71AD27a4676`, on Sepolia, Base Sepolia and BNB testnet. Older versions list the old one, `0x7226662bFF074F0E23B1af96D2c9f101921d3CA6`.
- 0564f61: The lookups and `snapshot.json` now read the same copy of the data, and `zkpay-registry verify` checks that copy.
  
  - `getSnapshot()` and everything in it is frozen, so no other code in your process can change a contract address.
  - `zkpay-registry verify` has no `--snapshot` option. It checks the installed package, with `--expect <file>` against the hash you committed.
  - `getAsset` finds an ERC-20 token in any letter case, and a Sui coin type with `::` or percent-encoded.
  - Fields that can hold a placeholder of a network that is not live yet say so in their type: `` `TBD-${string}` ``.
  - `REGISTRY_PACKAGE_NAME`, `PUBLIC_RPCS`, `PUBLIC_RPCS_UPDATED_AT` and the type `PublicRpcs` are gone. Use `getPublicRpcs(caip2)`.
- b003e69: `isOpen`, `isServed` and `isDeployed` say what the `status` of a contract means: it takes new payments, zkpay forwards its payments, it exists. `listNetworks({ deployment: isOpen })` lists the networks that take new payments.

### Patch Changes

- b003e69: Update bundled registry snapshot to registry-v0.1.0-next.4 (`67c4db5fb3a2cb1b372a3e70d7332f40c5ff6d76968b6e587e6066041ca116ff`).

## 2.0.1

### Patch Changes

- 4580011: Update the bundled registry snapshot with the new Solana devnet and Sui testnet deployments. `solana/1` on devnet is now program `4ArHunTVsxCx2EQuw4nZXJrefKqyB78kASWTiLikNT41`, and `sui/1` on Sui testnet is now Registry `0xde1a7eacbcca75e0f76839f32c2294a7a6cce094fd28332002e99ade26677085`.
  
  Payment IDs that name the earlier Solana devnet program or Sui testnet Registry no longer verify: `checkAnchor` returns `unsupported` with `code-mismatch`. Create new payment IDs for these two testnets. To verify the new ones, use this snapshot with version 2.0.1 of `@zkpay/sdk`, or of `@zkpay/family-solana` and `@zkpay/family-sui`; version 2.0.0 returns `code-mismatch` for them. The EVM deployments did not change.
  
  The public RPC list replaces two endpoints that stopped answering: `https://eth.drpc.org` for Ethereum and `https://sepolia.drpc.org` for Ethereum Sepolia.
