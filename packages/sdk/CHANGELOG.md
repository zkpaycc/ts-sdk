# @zkpay/sdk

## 2.14.1

### Patch Changes

- Make `DestinationWarning` a discriminated union and include `contractNetworks` and `nonContractNetworks` on `smart_contract_network_mismatch` warnings (`SmartContractNetworkMismatchWarning` / `UnfundedDestinationWarning`).
- Updated dependencies: `@zkpay/chains@2.14.1`.

## 2.13.0

### Minor Changes

- Update `sui/1` (`ae6f94f1c12b5a3695b634321de3ad514dd12f1f`) for one deployment with multiple `Registry` shards under a cold shared `Root`:
  - `checkAnchor` cryptographically verifies `Registry` 72-byte BCS (`id || root || index`) against `deriveSuiRegistryIdRaw(root, index)` and verifies the immutable publish transaction created `(packageId, rootId)`.
  - Export `deriveSuiRegistryIdRaw`, `deriveSuiRegistryId`, `findSuiRegistryIndex`, `parseSuiRegistryBcs`, `parseSuiRootBcs`, and `buildCreateRegistryTx`.
  - `mintId` picks uniformly across `activeAnchors(deployment)` and accepts optional `anchor` in `MintContext`.
  - `anchorOfPayment` / `anchorFromRegistry` accept an optional `expectedAnchor` matching unlisted future Sui shards derived from `rootId` (indices `0..255`).

## 2.12.0

### Minor Changes

- 190b24a: - `zkpay-recover sweep` on Sui forwards everything that is left when somebody else swept a part of the payment in the meantime. Before, it forwarded only the largest coin and reported success. Somebody who keeps sweeping small coins cannot hold up the other assets or the larger coins.
  - When somebody else forwarded an asset first, `zkpay-recover sweep` reads what is left of it, on every network, instead of ending with `no-record`. On EVM it no longer pays for a transaction that would move nothing.
  - `zkpay-recover sweep` names each asset that stays once, with the reason that came first.
  - `zkpay-recover sweep --print-unsigned` ends with exit code 6 when an asset stays that no transaction can move. It was 0. On Sui it still prints one transaction at a time, and `remaining` says how many come after it. When nothing is left to forward, it prints `"unsigned": []`.
  - `zkpay-recover sweep` ends with exit code 7 when nothing was sent and a balance could not be read. It was 5 when another asset could not be forwarded.
  - `pickSuiSweepCoins` takes coins of a single unit only when there are no larger ones. Anyone could change such a coin again and again for free to stop a sweep.
  - `isSuiSweepConflict` in `@zkpay/sdk/sui/sweep` says whether a sweep failed because somebody else was faster, with a coin or with the address balance. `simulateSweep` on Sui now reports a `conflict` for the address balance too.
- 256666b: Remove `@zkpay/sdk/pay`. It failed in apps whose bundler includes the SDK, such as a Vite or esbuild build for the browser, because it loaded the code of each network by a computed name. Import `@zkpay/sdk/evm/pay`, `@zkpay/sdk/solana/pay` or `@zkpay/sdk/sui/pay` instead.
- f758049: `checkDestination` and an anonymous `createPayment` with your own RPC refuse an ERC-20 or ERC-721 contract with the new code `destination_is_token`. WETH, for example, takes the network's coin, so it used to pass, and nobody could have got the payments to it back.
- fddcc18: When a node fails to answer `sendSolanaPayment`, the SDK looks the transaction up instead of passing the error on. It returns the signature of a payment that arrived, throws `PaymentFailedError` for one that failed, and otherwise `PaymentUnconfirmedError` with the `txHash` to look up and the `lastValidBlockHeight` after which it can't arrive any more. A payment that went through could look like an error before, and paying again paid twice. A payment that the network would not take any more is now a `PaymentRefusedError`, and nothing is sent. Its `reason` is `expired` when the payer took too long to sign. Sending the same plan again with the same `lifetime` returns the signature of the payment that arrived, also after the blockhash expired. When you pass `signAndSend`, your app sends the payment and has to do all this itself.
  
  The constructor of `PaymentUnconfirmedError` takes one object, `{ batchId, txHash, lastValidBlockHeight, cause }`.
  
  `detectEvmAtomicCapability` finds what a wallet lists for all chains under `0x0`, as EIP-5792 asks for.
- 6583714: `<zkpay-channel>`, `<zkpay-pay-button>` and `watchZkpayPayment` keep working where they stopped before:
  
  - `import '@zkpay/checkout/browser'` works in an app with a bundler. Bundlers dropped it before.
  - `<zkpay-channel>` accepts a contract that is closed for new payments, so a channel that exists keeps working. So does `anchorFromRegistry`: ask `isServed` from `@zkpay/registry` before you pay. No payment is created on a closed contract, also not with `anchorOverrides`.
  - `watchZkpayPayment` connects again after it lost its WebSocket or the server stopped answering, and polls until it has read the payment once more. It asks less often while the API fails, waits as `Retry-After` says for up to a minute, and ends its request when you stop it.
  - An address that somebody selects and copies by hand has no spaces.
  - `<zkpay-channel>` keeps the keyboard on the chosen network.
  - A popup also reports back when `checkoutUrl` is a link of your own that leads to the checkout. Opening a second checkout ends the first, so each event comes once.
  - `<zkpay-channel>` and `<zkpay-pay-button>` report an invalid list or entry with `zkpay-error`. They ignore a list that is equal to the last one, so a page that renders again no longer closes the choice of networks or changes the tab.
  
  What changes for your code:
  
  - The callbacks of `watchZkpayPayment` get a `PayerPayment` instead of a `Payment`. Every answer is checked against the payment id, and text that is no payment id throws.
  - Every failed request reaches `onError` and `zkpay-error` as a `TransportError`. HTTP errors were silent before.
  - `expected-destination=""` is an error, and so is an entry of `channels` whose `expectedDestination` has no value. Both turned the check off before.
  - `<zkpay-channel>` marks money on another network or in another token. The event for a token that zkpay doesn't list has no `amountFormatted` and no `assetSymbol`.
  - `element.channels` and `element.options` return what was set last, which is text when that was the attribute.
  - `openZkpayCheckout` opens only `https:` and `http:` links, needs a link with a payment id or the `paymentId`, refuses the two when they belong to different payments, and listens only to the window that it opened.
  - An option of `<zkpay-pay-button>` without a payment no longer opens the button's own payment.
- 044c6b2: `createPayment` takes an `idempotencyKey`, so a call that failed can be made again without creating a second payment. When `createPayment` ends without a clear answer, the error names the `idempotencyKey` of the call, or the `paymentId` without an `apiKey`. A busy API (429 or 5xx) gives a `ZkpayApiError` with its `code` and `status` for that too, where payments without an `apiKey` used to get a `TransportError`. `getOrCreateChannel` is sent again after a network error, passes the API's warnings to your `logger`, and refuses a channel that doesn't name your `referenceId`. A payment with a price expiry you didn't ask for, or with another `kind` or `referenceId` than the one you did, is refused.
  
  `readDeposit` refuses a network whose finality rule it doesn't know, where it used to count the newest block. `createEip155Reader` takes one `finality` option instead of `blockTag` and `blockDepth`, the same one that `adapter.createReader` has. It and `createSolanaRpcReader` refuse an option that they don't have, and a finality that Solana has no name for is read as `finalized`. `parseAssetAmount` and `formatAssetAmount` throw `SdkConfigError` for an unknown asset and list the ones the network has. `@zkpay/registry` exports `bundledRegistry`, the client for the registry it ships with.

### Patch Changes

- Updated dependencies [f758049]
- Updated dependencies [044c6b2]
  - @zkpay/core@2.12.0
  - @zkpay/registry@2.12.0

## 2.11.0

### Minor Changes

- The packages use a new zkpay contract on Sui testnet, `0xc5917c590dc622e957c1f83c6e888c81be8822aa5111312d7d460eb07f8e1788`. The fees stay in the contract, so the issuer of a coin can't stop a payment to a merchant by blocking the address that gets them.
  
  - Earlier versions don't work with this contract, and this version refuses Sui payments that were made for the one before. Update all five packages together and make new payments.
  - Every payment that goes straight to the contract now changes its shared `Registry`. When too many of them arrive at the same moment, Sui cancels some. That costs only gas and moves no money: pay again, or send the coins to the payment address, which has no such limit.
- What only made sense with the earlier Sui contract is gone:
  
  - `buildCreateRegistryTx` from `/sui/sweep`. The transaction of `buildImmutablePublishTx` creates the `Registry` too.
  - `treasury` and `freezeListObjectId` from the `schemeConstants()` of `/sui`.
  - `contents` from `SuiObjectMetadata`.
- `checkAnchor` on Sui reads the transaction that published the contract, and a custom `SuiReader` needs `getPublishTransaction` in place of `getPackage`. It returns the BCS of that transaction. A contract that was published in any other way than with `buildImmutablePublishTx` is a `code-mismatch`, and `patchMoveModuleSelfAddress` from `/sui` is gone.
- A few other leftovers are gone too:
  
  - `computeEip155Fee` from `/evm/sweep` and `computeSolanaFee` from `/solana`. Use `computeProtocolFee` from `@zkpay/sdk`, which splits an amount the same way on every network.
  - `findProgramAddressSync` from `/solana`.
  - `keyModeMismatch` from `API_ERROR_CODES`. The API sends `forbidden` with `key_mode_mismatch` in `details.reason`.
  - The defaults for `cancel_url`, `return_on` and `auto_redirect_seconds` of a payment. The API always sends them, and an answer without them is a `TransportError`.
- `sendEvmPayment` takes the network from the payment: `EvmPaymentPlan` has a `chainId`, and the option `chainId` is gone. A single transaction names that network and goes out only while the wallet is on it, otherwise you get a `WrongNetworkError`.
- Sending a payment on EVM or Sui has two new errors:
  
  - After a `PaymentFailedError` nothing was paid, so you can send the payment again. You get it when the wallet gave a batch up, when it shows the receipt of a batch that was reverted, and for a failed transaction on Sui. There `cause` has the reason.
  - A `PaymentUnconfirmedError` means that the wallet took the payment but doesn't name its transaction, for a batch within about a minute. The payment can still arrive, so don't send it again.

### Patch Changes

- `checkAnchor` on Sui doesn't take the RPC's word any more for which package a `Registry` belongs to. A dishonest RPC could name a package of its own there, and a payment that goes straight to the contract then went to that package. Now the `Registry` id in the payment id proves the package and its code.
- The code of the Sui contract is only in `/sui/sweep` now, so everything else that checks a Sui payment is almost 3 kB smaller.
- `sendEvmPayment` doesn't pay twice any more. When the wallet took a batch but can't tell its state, no other transaction follows, and viem repeats nothing that the payer signs. A `walletClient` with several transports is an `SdkConfigError`, because viem hands a payment on to the next one after an error.
- `sendEvmPayment` reports a batch that was reverted as failed, instead of returning its transaction.
- `sendEvmPayment` also falls back to a plain transfer when the wallet can't batch on this network (error 5710), can't run a batch as a whole (5760) or doesn't support the method (-32004).
- `sendEvmPayment` works with a viem `walletClient` that signs with its own key.
- A wallet that never answers doesn't hold up a payment for good. After 10 seconds `detectEvmAtomicCapability` answers `unsupported`, and `sendEvmPayment` asks again or stops with an error.
- Updated dependencies
  - @zkpay/core@2.11.0
  - @zkpay/registry@2.11.0

## 2.10.0

### Minor Changes

- Fix Sui party-object handling and receive-conflict detection (`SWP-19`):
  - `listCoins` in both Sui readers (`grpc-coins.ts` and `graphql-coins.ts`) returns only `AddressOwner` coins, excluding unreceivable party objects (`ConsensusAddressOwner`). GraphQL fails closed when `owner.__typename` is missing.
  - `readBalances` sums receivable `AddressOwner` coins via `listCoins` whenever `coinObjectsBalance > 0n` instead of trusting `GetBalance.coinBalance`.
  - Export `isSuiReceiveAbort` (structured `MoveAbort` code `3` on `0x2::transfer`) and `isSuiReceiveRefConflict` (matches `resolve_transaction` `RpcError` for deleted or version-mismatched `Receiving` inputs on the transaction) from `@zkpay/sdk/sui/sweep`.
  - Add optional `conflict?: boolean` on failed `SweepSimulation` results when `simulateSweep` hits a receive abort or stale `Receiving` ref conflict.

### Patch Changes

- Updated dependencies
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
- The new Solana program has fewer instructions, and that changes the Solana helpers:
  
  - **Breaking**: `hookExtras` in `@zkpay/sdk/solana/sweep` and `@zkpay/sdk/solana/pay` is a list of addresses. The program passes them to a transfer hook read-only, so there is no `isWritable`, and `SolanaHookExtraAccount` is gone.
  - **Breaking**: `prepareSolanaPayment` has no `payerSigner`, `blockhash` and `lastValidBlockHeight`. A plan names accounts only, `sendSolanaPayment` or your wallet signs it, and the other two had no effect.
  - **Breaking**: `prepareSolanaPayment` needs an `rpc`, and `planPayment` a `solanaRpc` for a payment on Solana. They try the payment there and take everything else from the chain, so `mintDecimals`, `destinationExists`, `destinationAtaExists`, `rentMinimumEmpty`, `priorDepositBalance` and `simulate` are gone, and a plan has no `fallbackWireSpecs`.
  - **Breaking**: `prepareSolanaPayment` throws the new `PaymentRefusedError` when the network would not take the payment. It used to return a plan that could not go through. `reason` says why: `insufficient_funds`, `amount_too_small`, `destination_frozen`, `unknown_token` or `other`.
  - Without a `computeUnitLimit`, a plan asks for the units that the payment used in the trial and 50,000 more, because wallets add checks of their own. It was a fifth more, which is too little for that on a payment in SOL.
  - A payment in SOL is a transfer to the deposit address and a sweep in one transaction, so it takes along SOL that already waits there.
  - **Breaking**: `getSweepTokenInstruction` doesn't open the merchant's token account any more, and takes no `sweeper`, `associatedTokenProgram` and `systemProgram`. Put the new `getCreateAssociatedTokenIdempotentInstruction` from `@zkpay/sdk/solana/sweep` in front of it. `buildSweep` does that for you, also when there is nothing to sweep, so look at the simulation before you send.
  - **Breaking**: `ZkpayInstruction` has no `PayNative`, and `PayToken` is `2`.
  - Fix: `planPayment` followed by `pay` with a `signer` failed for every payment on Solana with "Multiple distinct signers were identified".
  - Fix: `prepareSolanaPayment` with an `rpc` failed when the payment was too large for one transaction. It plans a transfer to the deposit address now.
  - Fix: a payer whose token account has CPI Guard on gets a transfer to the deposit address. The plan was a payment through the program, which Token-2022 refuses for such an account.
  - Fix: a transfer to the deposit address carries `computeUnitLimit` and `computeUnitPriceMicroLamports` too. It went out without the priority fee.
  - Fix: with `priorDepositTokenAccount`, `prepareSolanaPayment` reads the balance of that account and takes it along. It looked at the deposit's own token account.
  - `parseSolanaLogsByCall` in `@zkpay/sdk/solana` lists what each call of the program wrote to the log.
  
  On Sui:
  
  - **Breaking**: `suiFundingMode` in `planPayment`, `fundingMode` in `buildSuiPaymentTransaction` and the type `SuiFundingMode` are gone. A payment takes coins and the address balance of the sender alike.
- **Breaking**: `API_ERROR_CODES` has no `webhookUrlRequiresEndpoint`, because the API doesn't send that error any more.
- **Breaking**: `getPayment` takes the id of a payment and no digest. The API doesn't find a payment by its digest any more, so a digest already failed.

### Patch Changes

- 38b622c: Export `SOLANA_MAX_SUPPORTED_TRANSACTION_VERSION` (`1`) from `@zkpay/sdk/solana`, pass it from `zkpay-recover` on Solana `getTransaction` reads, and retry when `getTransaction` returns `meta: null`.
- Updated dependencies
  - @zkpay/core@2.9.0
  - @zkpay/registry@2.9.0

## 2.8.0

### Minor Changes

- **Breaking**: Remove `destinations` from `createZkpay(config?)`. Passing `destinations` throws a clear migration `SdkConfigError`. `createZkpay()` now works with zero arguments.
- With `apiKey`, `createPayment` uses the account's active dashboard destination automatically via terms-mode `POST /v2/payments` (with client-side validation, idempotency key retries, and response term verification) and rejects `destination` with `SdkConfigError` (API returns `409 destination_managed_by_account`).
- Without `apiKey`, `createPayment` requires per-payment `destination` and mints locally.
- Support `webhookUrl` override on both `createPayment` and `getOrCreateChannel`, with or without `apiKey`.
- Remove `destination` from `getOrCreateChannel`; require explicit `destination` on `createPaymentId`, `address` on `checkDestination(network, address)`, and `expectedDestination` on `assertOwnId(id, expectedDestination)`.
- **Breaking**: Remove `pinnedDestinations` and webhook error code `destination_not_pinned` from `@zkpay/sdk/webhooks` and `verifyWebhook` (and `pinnedDestination` from `createWebhookFixtures`). Payment IDs already commit to their destination; `getPayment`, `listPayments`, and `verifyWebhook` verify full cryptographic integrity so historical orders and channels keep working after destination changes.
- Add optional `expected.destination` to `VerifyWebhookExpectedTerms` (pure-JS address checks across EVM, Solana, and Sui, throwing `terms_mismatch` on mismatch).
- Reject empty `expectedMerchantId: ''` with `SdkConfigError` in `verifyDelivery`.
- Sync OpenAPI types (adding `destination_managed_by_account`) and spec webhook conformance vectors (`e25453114470e8ea6e9cc1d4256fb5b1a9198e39`).
- Fix `autoRedirectSeconds` max documented in README (`30` -> `60`).

## 2.4.1

### Patch Changes

- Sync OpenAPI types with API v2 (remove `GET /v2/forwards`, `ForwardLedgerItem`, `ForwardListResponse`, `refund_tx_hash`, and `'refunded'`; narrow `kind` to `'single' | 'per_customer'`).
- Guard `planEvmPayment` against stranding existing native deposit balances: when `priorDepositBalance > 0n` on native coin payments, route through an EIP-5792 `[transfer, sweep([zeroAddress])]` batch when supported or fall back to `plain-transfer` instead of calling `payNative`.

## 2.4.0

### Minor Changes

- Add shared atomic pay-and-sweep helpers (`@zkpay/sdk/pay`, `@zkpay/sdk/evm/pay`, `@zkpay/sdk/solana/pay`, `@zkpay/sdk/sui/pay`), Sui package linkage verification (`SuiPackageInfo.linkage`), and update the bundled registry snapshot (`registry-v0.1.0-next.5`) and scheme artifacts for the live testnet deployments across Sepolia, Base Sepolia, BNB Testnet, Solana Devnet, and Sui Testnet.

### Patch Changes

- Updated dependencies
  - @zkpay/core@2.4.0
  - @zkpay/registry@2.4.0

## 2.3.0

### Minor Changes

- b003e69: EVM payments use the new zkpay contract, `0xBcf93629b2617D5Cc2c624Fe33Faf71AD27a4676`, on Sepolia, Base Sepolia and BNB testnet.
  
  - This version refuses payments that were made for the old contract, `0x7226662bFF074F0E23B1af96D2c9f101921d3CA6`: `getPayment` throws a `DestinationMismatchError`, and `listPayments` puts them in `unverified`. `zkpay-recover@2.2.0` still sweeps them.
  - Older versions still make payments for the old contract, and the API refuses those with `unsupported_anchor`. So update if you use one of these networks.
  - A sweep that runs out of gas reverts, so it pays both the merchant and the fee, or nothing. The error is `RanOutOfGas` when the code of the merchant's wallet or of the token used up the gas. `FeeGasTooLow` is gone.
  - In `ZKPAY_DEPOSIT_FACTORY_ABI`, each item of `sweepMany` has a `gasLimit`.
  - `schemeConstants()` from `@zkpay/sdk/evm` has no `feeGas` and no `feeOverhead`, because the contract keeps no gas back any more.
- b003e69: `@zkpay/sdk/evm` exports `EIP7708_SYSTEM_ADDRESS`, the address in whose name networks with EIP-7708 log each transfer of the coin.
- b003e69: A registry that lists a contract with a status newer than this version works too. Before, the SDK refused the payments through that contract as if they went through another one.
- 0564f61: When the SDK does not know something, it says so. It no longer answers with a zero, a guess or an unclear error. Creating a payment, reading it back and checking a webhook use the same calls as before.
  
  What can need a change in your code:
  
  - `createPayment` throws a `TransportError` when it got no clear answer, and `error.paymentId` names the payment that can exist then. Look for it with `getPayment` before you create another one. Before, you got a `TypeError` or a `ZkpayApiError` with the code `http_502`, and no id.
  - `listPayments` puts payments that do not match their id in `unverified`, with the reason. Before, one of them made the whole call throw.
  - An option or parameter that the SDK does not know, or that is `undefined`, throws `SdkConfigError`. `apiKey: process.env.ZKPAY_API_KEY` now fails at the start when the variable is not set.
  - `readDeposit` throws `BalanceUnreadableError` when a token does not answer. Before, that balance was 0. An RPC of another network throws `WrongNetworkError`.
  - `readDeposit` and `checkDestination` read the newest block that counts as final: `finalized` on Ethereum, BNB Smart Chain and Solana, `safe` on Base. Before, they read the latest one, and `confirmed` on Solana. So money shows up later now: after about 15 minutes on Ethereum, two on Base, and seconds elsewhere.
  - A Solana token by address needs `standard: 'spl'` or `standard: 'token-2022'`, because the token program is part of the id. `readSolanaTokenStandard` from `@zkpay/sdk/solana` asks the chain.
  - Every field of a payment in an API answer is checked, and `sequence` has to be there. If you host zkpay yourself, update it before the SDK. In a webhook, every field that follows from the id is checked, now with the deposit address, the contract and the expiry.
  - `logger` needs a `warn` method, and `debug` is gone.
  - The type `WebhookPaymentPayload` is now `PayerPayment`. `OpenApiComponents`, `OpenApiPaths` and `OpenApiWebhooks` are gone.
  - `@zkpay/sdk/webhooks` no longer exports `computeWebhookDigest`, `recoverWebhookSigner`, `WEBHOOK_DOMAIN`, `WEBHOOK_DOMAIN_SEPARATOR` and `WEBHOOK_TYPEHASH`. `verifyWebhook` does what they were for. `@zkpay/sdk/mint` no longer exports `DEFAULT_CHECKOUT_ORIGIN`, `DEFAULT_LAUNCH_ADAPTERS` and the type `ResolvedAssetTerm`.
  - In `@zkpay/sdk/testing`, `createWebhookFixtures` takes your wallet as `destination` instead of `destinationHex`. Its option `anchorHex` and the constant `TEST_WEBHOOK_SIGNER_ROTATION` are gone.
  
  What is new:
  
  - A destination can be a list: `evm: [newWallet, oldWallet]`. New payments go to the first wallet, and payments to the others still count as yours.
  - `zkpay.getAsset('bnb', 'USDC')` returns the id and the decimals of an asset.
  - `parsePayment(id, answer)` checks a payment that you fetched without the client, for example in a browser.
  - The main entry exports every error class: also `TransportError`, `RpcError`, `WrongNetworkError`, `BalanceUnreadableError` and those of `@zkpay/core`.
  - The client works in Cloudflare Workers without passing `fetch`.
  
  For wallets, explorers and sweepers that use the adapters:
  
  - Each `/sweep` entry exports `readSweepOutcome`, which reads from the contract's records what a sent transaction forwarded. `simulateSweep` takes the result of `buildSweep` on every chain and returns the same kind of outcome.
  - `createReader(url, { network })` refuses an RPC of another network. Every reader throws when a balance cannot be read.
  - On Sui, a sweep takes at most 500 coin objects of a type, the largest first, so an address with more needs more than one. `pickSuiSweepCoins` from `@zkpay/sdk/sui/sweep` makes the same choice for your own list. `buildSweep` finds the package itself and has no `packageId` option, and the gRPC reader has `call` instead of `client`.
  - On Solana, `toTransactionMessage` turns the result of `buildSweep` into a message with your blockhash, and the options `recentBlockhash` and `treasury` are gone.
  - `@zkpay/sdk/mint` exports `resolveAsset` instead of `resolveAssetInput`. `mintId` has no `scheme` and no `anchorOverride`.
  - Constants and helpers that only the adapters used are no longer exported, for example `computeCreate2Address` on EVM, `verifyUpgradeableProgramAccounts` on Solana, and the generated client of the program in `@zkpay/sdk/solana/sweep`.

### Patch Changes

- b003e69: Update bundled registry snapshot to registry-v0.1.0-next.4 (`67c4db5fb3a2cb1b372a3e70d7332f40c5ff6d76968b6e587e6066041ca116ff`).
- Updated dependencies [b003e69]
- Updated dependencies [0564f61]
- Updated dependencies [b003e69]
- Updated dependencies [b003e69]
- Updated dependencies [0564f61]
  - @zkpay/registry@2.1.0
  - @zkpay/core@2.2.0

## 2.2.0

### Minor Changes

- 7819c95: Check your amounts before you upgrade. Every amount is now in the asset's smallest unit, and the SDK never converts it. `amount: '100'` used to mean 100 USDC and now means 0.0001 USDC. Write `'100000000'` on Base, where USDC has 6 decimals, and `'100000000000000000000'` on BNB Chain, where it has 18. A decimal point throws an `AmountError`. The same goes for `expected.amount` in `verifyWebhook`.
  
  This release also makes the merchant interface simpler. Names are plain words, and every setting is given once, in `createZkpay`. Code written for 2.1 needs these changes:
  
  - `asset` is required. For a network's own coin, use its symbol, such as `'ETH'`. Leave `amount` out to accept any amount, on every network.
  - `createOrder`, `orderId` and `orderSecret` are gone, and so is `orderNonce` in `@zkpay/core`. Every call creates a new payment, so save `payment.id` before you show the address. Ids you already have stay valid.
  - `merchantReference` is now `referenceId`. It is only a label.
  - `zkpay.mintId` is now `zkpay.createPaymentId`.
  - `verifyWebhook` takes `isMyPayment: (id) => boolean` instead of `expectedPaymentId`, and accepts only `true` from it. Its `expected` takes a network name and a symbol, and an unknown one throws `SdkConfigError`. Set `webhookSigners` and `webhookEnvironment` in `createZkpay`, not on each call.
  - `isPaid(payment)` is new. It says whether the payment is confirmed, in full or short by no more than your tolerance. It is always false for a payment that can be paid many times: one without an amount, or of kind `reusable` or `per_customer`.
  - `getPayment`, `createPayment` and `listPayments` now check that each payment's network, asset, amount, destination, digest and ref match its id, and `getPayment` that it is the payment you asked for. A mismatch throws `DestinationMismatchError` with the `field`.
  - An asset id is taken only when it fits the network. Before, any `slip44` id meant the network's own coin and any EVM namespace meant ERC-20. Unknown and malformed assets now all throw the same `SdkConfigError`, which lists the symbols of the network. `zkpay-recover --asset` follows the same rule.
  - `createZkpay` throws when two keys of `destinations`, `rpcs` or `anchorOverrides` mean the same chain, and when an anchor override belongs to another network.
  - `parseAmount` and `formatAmount` are gone.
  - `destinations` takes `evm` instead of `eip155`. `solana` and `sui` stay the same.
  - `network` takes a name such as `'base'`, `'sepolia'` or `'solana-devnet'`. CAIP-2 ids still work. `NETWORKS` is no longer exported here; it is in `@zkpay/registry`.
  - `checkDestination` and `readDeposit` work without an RPC and use public ones. To use your own, set `rpcs: { base: 'https://...' }`. The `rpc` and `reader` options of single calls are gone; `rpcs` also takes a reader. `createPayment` still checks the destination first only when `rpcs` has the network.
  - `checkDestination(network, address)` replaces `checkDestination(network, { destination })`.
  - `readDeposit(id, { assets })` takes the same assets as `createPayment`, such as `'USDC'`.
  - The main entry exports only what a merchant uses. The standalone `mintId`, `anchorFromRegistry` and `resolveAssetInput` are in `@zkpay/sdk/mint`, next to the new `resolveNetwork`, and the standalone `verifyWebhook` and its helpers in `@zkpay/sdk/webhooks`. `SDK_LAUNCH_FAMILIES`, `SDK_REGISTRY_SOURCE` and the `sleep` option are gone.
  - Solana payments ask for a plain transfer. The `server` kind of `PaymentRequest` and the `mode` option of `buildSolanaPaymentRequest` are gone, because the API no longer builds Solana transactions. `parse` no longer reads `/api/solana/tx/<id>` links.
  - `parse` no longer reads order links (`/o`), and the `order` and `shortLink` kinds are gone. Such a link is now `unknown`.
  - The API types match the current zkpay API. Payments have `checkout_url` and no `order`, `owner.merchant_reference` is `owner.reference_id`, and the types for orders are gone.

### Patch Changes

- Updated dependencies [7819c95]
  - @zkpay/core@2.1.0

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
