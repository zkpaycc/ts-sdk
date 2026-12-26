---
'@zkpay/sdk': minor
---

When the SDK does not know something, it says so. It no longer answers with a zero, a guess or an unclear error. Creating a payment, reading it back and checking a webhook use the same calls as before.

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
