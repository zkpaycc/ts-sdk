---
"@zkpay/core": minor
"@zkpay/sdk": minor
"zkpay-recover": minor
---

A simpler merchant interface. Names are plain words, and every setting is given once, in `createZkpay`.

- `destinations` takes `evm` instead of `eip155`. `solana` and `sui` stay the same.
- `network` takes a name such as `'base'`, `'sepolia'` or `'solana-devnet'`. CAIP-2 ids still work. `NETWORKS` is no longer exported here; it is in `@zkpay/registry`.
- `checkDestination` and `readDeposit` work without an RPC and use public ones. To use your own, set `rpcs: { base: 'https://...' }`. The `rpc` and `reader` options of single calls are gone; `rpcs` also takes a reader. `createPayment` still checks the destination first only when `rpcs` has the network.
- `checkDestination(network, address)` replaces `checkDestination(network, { destination })`.
- `readDeposit(id, { assets })` takes the same assets as `createPayment`, such as `'USDC'`.
- `createOrder` returns `{ order, checkoutUrl }`, like `createPayment`, and registers nothing until every option is valid.
- `verifyWebhook` takes a network name, a symbol and a decimal amount in `expected`. A decimal amount needs `asset`. Set `webhookSigners` and `webhookEnvironment` in `createZkpay`, not on each call.
- The main entry exports only what a merchant uses. The standalone `mintId`, `anchorFromRegistry` and `resolveAssetInput` are in `@zkpay/sdk/mint`, and the standalone `verifyWebhook` and its helpers in `@zkpay/sdk/webhooks`. `SDK_LAUNCH_FAMILIES`, `SDK_REGISTRY_SOURCE` and the `sleep` option are gone.
- Solana payments ask for a plain transfer. The `server` kind of `PaymentRequest` and the `mode` option of `buildSolanaPaymentRequest` are gone, because the API no longer builds Solana transactions. `parse` no longer reads `/api/solana/tx/<id>` links.
