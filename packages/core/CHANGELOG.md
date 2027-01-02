# @zkpay/core

## 2.13.0

### Minor Changes

- Add optional `rootId` and `registries` fields to `ListedDeployment` for multi-registry Sui deployments.

## 2.12.0

### Minor Changes

- f758049: `checkDestination` and an anonymous `createPayment` with your own RPC refuse an ERC-20 or ERC-721 contract with the new code `destination_is_token`. WETH, for example, takes the network's coin, so it used to pass, and nobody could have got the payments to it back.

## 2.11.0

### Minor Changes

- The packages use a new zkpay contract on Sui testnet, `0xc5917c590dc622e957c1f83c6e888c81be8822aa5111312d7d460eb07f8e1788`. The fees stay in the contract, so the issuer of a coin can't stop a payment to a merchant by blocking the address that gets them.
  
  - Earlier versions don't work with this contract, and this version refuses Sui payments that were made for the one before. Update all five packages together and make new payments.
  - Every payment that goes straight to the contract now changes its shared `Registry`. When too many of them arrive at the same moment, Sui cancels some. That costs only gas and moves no money: pay again, or send the coins to the payment address, which has no such limit.
- `ListedDeployment.treasury` is optional, because a Sui contract has none. `defineAdapterConformanceSuite` also runs without an `unknownDeployment`.
- `SuiReader` has `getPublishTransaction` in place of `getPackage`. It returns the BCS of the transaction that published a package, or `null` when nothing has that id. `SuiPackageInfo` and the anchor failure `not-immutable` are gone.
- `encodeTerms` isn't exported any more, and a `PaymentRequest` has no `note`. Nothing used them.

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

## 2.2.0

### Minor Changes

- 0564f61: `parse` names the payee of another wallet's payment link only when the link has exactly one, and with its `network` when the link says it. An unusual `ethereum:`, `sui:`, `ton:` or `near:` link is `unknown`. Payment ids are read and written as before.
  
  - An adapter also needs `tokenStandards`, `encodeToken` and `deploymentConstants`. `createReader` takes `{ network, finality }`.
  - `defineAdapterConformanceSuite` needs `deployment`, `unknownDeployment`, `tokens`, `assets` and `invalidAnchorId` in its fixture. It checks that an adapter reports no balance and no accepted destination when the node is down. `runAdapterConformanceChecks` is gone.
  - New types for what a sweep paid: `SweepOutcome`, `UnconfirmedAsset` and `UnconfirmedReason`. `UnsignedSweep.summary` has the `deposit` address. `SweepOptions` only has `sender`.
  - `AssetRef.decimals` can be `undefined`, when nobody knows them.
  - New entry `@zkpay/core/bytes` with the helpers for bytes and hex.
  - `toCaip19` returns `undefined` for bytes that name no asset.
  - Constants that no other package needs are no longer exported, among them `FAMILIES`, `FORMAT_VERSION_V2`, `NONCE_BYTES` and `ID_HRP`.

## 2.1.0

### Minor Changes

- 7819c95: Order links and the order nonce are gone.

  - `orderNonce` is no longer exported. Ids you already have stay valid.
  - `parse` no longer reads order links (`/o`), and the `order` and `shortLink` kinds are gone. Such a link is now `unknown`.
  - `PaymentRequest` no longer has the `server` kind.


## 2.0.2

### Patch Changes

- ea891c3: Remove the `TronReader`, `TvmReader`, `NearReader` and `NearAccountView` types and the `stateInit` deposit extra. No published adapter used them. Payment IDs for those chains still encode and decode as before.

## 2.0.1

### Patch Changes

- 4580011: Reader errors name only the origin of the RPC URL, without its path and query. The EVM, Solana and Sui readers check every URL when they are created and throw a `RangeError` for one that `fetch` cannot request: one that is not `http://` or `https://`, or that has a username or password. A relative URL still works where there is a page to resolve it against.
  
  Upgrade the `@zkpay` packages together. A family package refuses a `VerifiedAnchor` made by another installed copy of `@zkpay/core`.
- 4580011: Support the `sui/1` package whose `Registry` stores its treasury. `checkAnchor` verifies a Registry only when its treasury is the scheme treasury, and leaves the anchor unchecked when the treasury cannot be read. `anchorFromRegistry` refuses a `sui/1` deployment that names another treasury. `buildCreateRegistryTx` creates the Registry after `buildImmutablePublishTx`, which no longer does. `checkAnchor` adds the error as `cause` when it returns `reader-failed` for a Sui ID.
  
  Both Sui readers report an object as missing only when the server says so for that object. Any other failure throws, including an HTTP 404 from the endpoint, so `checkAnchor` and `checkDestination` return `unchecked`.
  
  `checkAnchor` verifies a `sui/1` package only when its publish transaction is exactly the publish and `0x2::package::make_immutable`, as `buildImmutablePublishTx` builds it. Any other publish is `not-immutable`, and a publish transaction that cannot be read leaves the anchor unchecked. `SuiPackageInfo.upgradeCapId` is replaced by the required `immutable`.
  
  Fullnodes prune old transactions, so `createSuiGrpcReader` takes a `historyUrl`: a Sui GraphQL URL that it asks for the publish transaction when the gRPC endpoint cannot return it, for example because it pruned it. The reader checks the answer against the transaction digest from the gRPC endpoint.
  
  `zkpay-recover` sets it from the new `--history-rpc <graphql-url>` option, or else from the public Sui GraphQL URL of the network, so Sui payment IDs can be recovered through public fullnodes after the publish transaction is pruned. A failed anchor check now prints the cause. `sweep` refuses a Sui GraphQL `--rpc` with a clear message, and the public Sui suggestions list only gRPC URLs. `--rpc` and `--history-rpc` must be `http://` or `https://` URLs without a username or password.
  
  This breaks `@zkpay/sdk` callers that pass their own Sui reader written for 2.0.0. A custom `SuiReader` must return the raw Move bytes of the Registry as `content.contents` from `getObject`, or the anchor stays unchecked. Its `getPackage` must set `immutable` to `true` only when the publish transaction proves it, and throw when it cannot read that transaction.
