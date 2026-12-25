---
"@zkpay/core": minor
"@zkpay/sdk": minor
"zkpay-recover": minor
---

Check your amounts before you upgrade. Every amount is now in the asset's smallest unit, and the SDK never converts it. `amount: '100'` used to mean 100 USDC and now means 0.0001 USDC. Write `'100000000'` on Base, where USDC has 6 decimals, and `'100000000000000000000'` on BNB Chain, where it has 18. A decimal point throws an `AmountError`. The same goes for `expected.amount` in `verifyWebhook`.

This release also makes the merchant interface simpler. Names are plain words, and every setting is given once, in `createZkpay`. Code written for 2.1 needs these changes:

- `asset` is required. For a network's own coin, use its symbol, such as `'ETH'`. Leave `amount` out to accept any amount, on every network.
- `createOrder`, `orderId` and `orderSecret` are gone, and so is `orderNonce` in `@zkpay/core`. Every call creates a new payment, so save `payment.id` before you show the address. Ids you already have stay valid.
- `merchantReference` is now `referenceId`. It is only a label.
- `zkpay.mintId` is now `zkpay.createPaymentId`.
- `verifyWebhook` takes `isMyPayment: (id) => boolean` instead of `expectedPaymentId`. Its `expected` takes a network name and a symbol. Set `webhookSigners` and `webhookEnvironment` in `createZkpay`, not on each call.
- `isPaid(payment)` is new. It says whether the full amount arrived and is confirmed.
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
