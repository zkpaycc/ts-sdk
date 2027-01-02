# `@zkpay/sdk`

Creates zkpay payments, checks whether they are paid and verifies webhooks. Your server derives and checks every payment address itself, so nobody at zkpay can change where the money goes.

## Install

```sh
npm install @zkpay/sdk
```

It needs Node.js 26 or newer.

## Create a payment

With a zkpay account (`apiKey`), every payment goes to your active destination for that network from the dashboard:

```ts
import { createZkpay, parseAssetAmount } from '@zkpay/sdk';

const zkpay = createZkpay({
  apiKey: process.env.ZKPAY_API_KEY!,
});

const { payment, checkoutUrl } = await zkpay.createPayment({
  network: 'base-sepolia',
  asset: 'USDC',
  amount: parseAssetAmount('10.00', 'base-sepolia', 'USDC'),
});
```

Without an account, leave out `apiKey` and pass `destination` on each payment:

```ts
const anon = createZkpay();

const { payment: anonPayment, checkoutUrl: anonCheckoutUrl } = await anon.createPayment({
  network: 'base-sepolia',
  asset: 'USDC',
  amount: parseAssetAmount('10.00', 'base-sepolia', 'USDC'),
  destination: '0x1111111111111111111111111111111111111111',
  webhookUrl: 'https://shop.example/webhooks/zkpay',
});
```

Save `payment.id` in your database, then send the customer to `checkoutUrl`. Every call without an `idempotencyKey` creates a new payment with its own address, so without the id you can't tell what the customer paid for.

| Option | What it does |
| --- | --- |
| `network`, `asset` | Where and in what the customer pays, from [the table below](#networks-and-assets) |
| `destination` | Required when `apiKey` is not set. Rejected with `apiKey`, because accounts always use their active dashboard destination |
| `amount` | In the asset's smallest unit. Leave it out to accept any amount |
| `redirectUrl`, `cancelUrl` | Where checkout sends the customer after the payment, and where its back link goes before it |
| `returnOn` | `'detected'` lets the customer return as soon as the full amount is seen on chain, `'confirmed'` only once it is final |
| `autoRedirectSeconds` | How long checkout waits before it returns the customer by itself: 5 by default, 60 at most, and `0` turns it off |
| `quoteExpiry` | When the price stops being valid |
| `referenceId`, `metadata` | Your own labels, such as an order number. `referenceId` needs an `apiKey` |
| `idempotencyKey` | Needs an `apiKey`. Any text of your own, such as an order number. For 24 hours, the same key with the same options returns the same payment instead of a new one, and with other options it fails with `idempotency_conflict` |
| `webhookUrl` | Where to send events for this payment. Works with or without an `apiKey`; with an `apiKey`, it replaces your dashboard endpoints for this payment only |

Within one call, the SDK sends a failed request again without creating a second payment. If the call still ends without a clear answer, the payment can exist by then, and the error says how to find it. That is a `TransportError`, or a `ZkpayApiError` with the `status` 429 or 5xx.

- With an `apiKey`, call `createPayment` again with the same options and `error.idempotencyKey`, and you get that payment. It is your own `idempotencyKey` if you set one.
- Without one, look for it with `getPayment(error.paymentId)` before you create another.

## Check whether it is paid

```ts
import { isPaid } from '@zkpay/sdk';

const status = await zkpay.getPayment(payment.id);
if (isPaid(status)) {
  await shipOnce(status.id);
}
```

`isPaid` is true once the payment is confirmed, also when it came late, was too much, or was short by no more than the tolerance of your account. It is always false for a payment without an amount.

`isDetectedInFull` is true earlier, when the full amount was seen on chain but can still disappear. Use it for what the customer sees, never to ship.

## Handle webhooks

```ts
import type { WebhookEvent } from '@zkpay/sdk';

const checks = {
  isMyPayment: (id: string) => savedPaymentIds.has(id),
  expectedMerchantId: process.env.ZKPAY_MERCHANT_ID!,
};

async function handleEvent({ type, data }: WebhookEvent): Promise<void> {
  if (type === 'payment.confirmed' && data.payment && isPaid(data.payment)) {
    await shipOnce(data.payment.id);
  }
}

async function handleWebhook(request: Request): Promise<Response> {
  const { event } = await zkpay.verifyWebhook(await request.text(), request.headers, checks);
  await handleEvent(event);
  return new Response(null, { status: 204 });
}
```

`verifyWebhook` needs the exact bytes you received. In Express, use `express.raw`, because `express.json` changes them:

```ts
app.post('/webhooks/zkpay', express.raw({ type: 'application/json' }), async (req, res) => {
  const { event } = await zkpay.verifyWebhook(req.body, req.headers, checks);
  await handleEvent(event);
  res.sendStatus(204);
});
```

- `isMyPayment` must return exactly `true`, and only for an id you saved when you created the payment. Anyone can create a payment to your wallet, and zkpay signs the webhooks for that one too.
- `expectedMerchantId` is your account id, shown under Webhooks in the dashboard. Events without a payment need it, such as the `webhook.ping` that is sent when you add an endpoint. Leave it out if you only use `webhookUrl` without an account.
- `payment.seen` and `payment.partial` are signed too, so check the `type` before you ship.
- An event can arrive twice, or after a newer one. Ship once for each payment id. For a payment that can be paid many times, count each `payment.confirmed` once by the `webhookId` that `verifyWebhook` returns.
- If you store a payment's status, store its `sequence` too, and replace it only with an equal or higher one. Never skip a `payment.confirmed` because of its `sequence`.
- `expected: { network: 'base-sepolia', asset: 'USDC', amount: '10000000', destination: '0x...' }` in the checks also compares the payment with your own record.

A failed check throws a `WebhookVerificationError`. The signers ship with the package and are never fetched, so upgrade when a release announces a new one.

## Reuse one address for a customer

`getOrCreateChannel` returns the same address each time for the same `referenceId`. It needs an `apiKey`.

```ts
const channel = await zkpay.getOrCreateChannel({
  network: 'base-sepolia',
  asset: 'USDC',
  referenceId: 'customer:alice',
  // optional: overrides dashboard endpoints for this channel only when created
  webhookUrl: 'https://shop.example/webhooks/zkpay',
});
```

The customer can pay any amount, any number of times, and each transfer sends its own `payment.confirmed`.

## Networks and assets

| `network` | Destination | `asset`, with its decimals |
| --- | --- | --- |
| `ethereum` | `evm` | USDC 6, USDT 6, ETH 18 |
| `base` | `evm` | USDC 6, ETH 18 |
| `bnb` | `evm` | USDT 18, USDC 18, BNB 18 |
| `solana` | `solana` | SOL 9, USDC 6, USDT 6 |
| `sui` | `sui` | USDC 6, SUI 9 |
| `sepolia` | `evm` | USDC 6, ETH 18 |
| `base-sepolia` | `evm` | USDC 6, ETH 18 |
| `bnb-testnet` | `evm` | tBNB 18 |
| `solana-devnet` | `solana` | SOL 9, USDC 6 |
| `sui-testnet` | `sui` | USDC 6, SUI 9 |

Only the testnets are open for payments today, mainnet is soon. `createPayment` on another network throws and lists the ones that are open. `network` also takes a CAIP-2 id such as `eip155:84532`.

An amount is a string of digits or a `bigint` in the asset's smallest unit. The same token can have other decimals on another network, so let the SDK convert:

```ts
import { formatAssetAmount } from '@zkpay/sdk';

parseAssetAmount('10.00', 'base', 'USDC'); // '10000000'
parseAssetAmount('10.00', 'bnb', 'USDC'); // '10000000000000000000'
formatAssetAmount('10000000', 'base', 'USDC'); // '10.00'
```

If a payment is too small to be forwarded on its own, `payment.warnings` holds `below_sweep_threshold`, and your `logger` gets the warning too.

## Options

Everything is optional in `createZkpay()`. A mistake in an option throws right there and not at the first payment.

| Option | What it does |
| --- | --- |
| `apiKey` | A `zk_test_` or `zk_live_` key. Payments use your active dashboard destination for that network and appear in `listPayments()`. Without one, pass `destination` on each `createPayment` |
| `rpcs` | Your own RPC endpoints, such as `{ base: 'https://...' }`. Other networks use public ones |
| `logger` | Gets warnings, for example `console`. It never gets keys, payloads or webhook bodies |
| `timeoutMs`, `fetch` | For requests to the zkpay API. The default timeout is 10,000 ms |
| `baseUrl`, `checkoutOrigin`, `webhookSigners`, `webhookEnvironment` | For a zkpay you host yourself |
| `snapshot`, `anchorOverrides`, `adapters` | For local chains and chains the SDK does not include |

An exchange deposit address works as a destination only if the exchange needs no memo or tag.

To change your destination wallet, update it in the dashboard. New payments go to the new wallet right away. Older payments and payment channels keep paying their original wallet and keep working without any code change.

## Check things yourself

| Method | What it does |
| --- | --- |
| `validateDestination(networks, address)` | Asks the chain(s) whether a wallet can take the network's own coin, refuses non-wallets (such as a token contract, Solana program, or Sui object), and warns about cross-network smart-contract mismatches or unfunded destinations |
| `inspectPaymentId(id)` | Decodes a payment id, verifies its anchor against the registry, derives its deposit address, and returns normalized asset and checkout metadata |
| `inspectAsset(network, asset)` | Reads on-chain asset metadata (decimals, symbol, name) when available, falling back to the registry |
| `normalizeAddress(networkOrFamily, address)`, `isSameAddress(networkOrFamily, a, b)` | Normalizes or compares addresses using the family adapter rules |
| `assertOwnId(id, expectedDestination)` | Throws unless the id is intact and pays `expectedDestination`. It doesn't say who created the payment |
| `readDeposit(id)` | Reads what a payment address holds, from the chain and not from zkpay. It counts money once the registry calls it confirmed: after 6 blocks on Ethereum (about a minute), 100 on Base (20 seconds), and when it is final elsewhere (seconds). Ethereum and Base can in rare cases still undo such a block |
| `createPaymentId(params)` | Creates a payment id locally for `params.destination` with no network call. Nothing watches that payment until its id is registered |

Before you ship on the answer of `readDeposit`, set your own RPC in `rpcs`: a dishonest one can report money that is not there.

The SDK checks every payment the API returns against its id: network, asset, amount, destination and payment address. In `listPayments()`, payments that fail are not in `data` but in `unverified`, with the reason. `parsePayment(id, answer)` checks a payment that you fetched without `createZkpay`, for example in a browser. It doesn't know your wallets and doesn't check the payment address, so do both before you show an address.

## Errors

Every error extends `ZkpayError` and has a `code`.

| Class | When |
| --- | --- |
| `SdkConfigError`, `AmountError`, `AddressError` | An option, an amount or an address is wrong. The message says what to write instead |
| `UnsupportedAnchorError` | The network is not open for payments |
| `DestinationRefusedError` | Your wallet can't take the network's own coin, or it isn't a wallet, such as a token contract. `reason` says which. Only checked when you set an RPC for the network |
| `ZkpayApiError` | The API refused the request, or it is too busy to answer it. It has `status`, `code`, `param` and `requestId` |
| `TransportError` | No usable answer came back, from the API, an RPC or the payer's wallet |
| `DestinationMismatchError` | A payment is not yours, or not the one you asked for. `field` names what differs. Don't show its address to anybody |
| `WebhookVerificationError` | A webhook did not pass a check |
| `WrongNetworkError`, `RpcError`, `BalanceUnreadableError` | An RPC or the payer's wallet is on another network, or an RPC refused the request or did not return a balance |
| `PaymentFailedError` | The payment was tried and moved no money, so it can be sent again. On Solana and Sui, `cause` has the reason |
| `PaymentUnconfirmedError` | A payment may have gone out, and nobody says yet whether it went through. It can still arrive, so don't send it again before you know that it failed. `getPayment` shows it once it has arrived. For a batch on EVM, the wallet may answer `wallet_getCallsStatus` for the `batchId` later. On Solana, ask `getSignatureStatuses` for the `txHash` with `searchTransactionHistory: true`. It can't arrive any more when the network still doesn't know it after the block height has passed `lastValidBlockHeight`, about a minute later. That height is not set when the wallet chose a blockhash or a nonce itself |
| `PaymentRefusedError` | The network would not take a payment on Solana, so nothing was sent. The SDK tries it when you plan it and again just before it sends it. `reason` is `insufficient_funds`, `amount_too_small`, `destination_frozen`, `unknown_token`, `expired` (it was signed too long ago, so a new try can work) or `other` |

## Any token

Each network's own coin, USDC and USDT are watched and forwarded automatically. For another token, create the id with `createPaymentId`, then watch it yourself and forward it with [`zkpay-recover`](https://github.com/zkpaycc/ts-sdk/tree/main/packages/recover):

```ts
const { id } = await zkpay.createPaymentId({
  network: 'base-sepolia',
  asset: { address: '0x4200000000000000000000000000000000000006', decimals: 18 },
  amount: '500000000000000000', // 0.5
  destination: '0x1111111111111111111111111111111111111111',
});
const { balances } = await zkpay.readDeposit(id);
```

On Solana, add `standard: 'spl'` or `standard: 'token-2022'`, because the token program is part of the id. `readSolanaTokenStandard` from `@zkpay/chains/solana` asks the chain which one a mint has.

## Other imports

| Import | What for |
| --- | --- |
| `@zkpay/sdk/mint` | `mintId` creates an id for any destination, with no HTTP code, for browsers and points of sale |
| `@zkpay/sdk/webhooks` | `verifyWebhook` alone, for small receivers. It checks everything but the payment address |
| `@zkpay/sdk/testing` | `signTestEvent` and `createWebhookFixtures`, for your webhook tests |

| `@zkpay/sdk/openapi` | Generated TypeScript types (`paths`, `components`, `operations`, `webhooks`) matching the pinned `openapi.sha256` |

### Chain adapters

Wallets, explorers and recovery tools use [`@zkpay/chains`](https://github.com/zkpaycc/ts-sdk/tree/main/packages/chains). `@zkpay/sdk` itself has zero chain library dependencies and exposes only chain-agnostic interfaces. The heavy subpaths of `@zkpay/chains` require their peer library:

| Networks | Import | With a chain library | Library |
| --- | --- | --- | --- |
| EVM | `@zkpay/chains/evm` | `/evm/pay`, `/evm/sweep` | `viem` |
| Solana | `@zkpay/chains/solana` | `/solana/pay`, `/solana/sweep` | `@solana/kit` |
| Sui | `@zkpay/chains/sui` | `/sui/pay`, `/sui/sweep`, `/sui/grpc` | `@mysten/sui` |

Each main import has its adapter (`eip155Adapter`, `solanaAdapter`, `suiAdapter`), pure-JS helpers, and a reader over `fetch` (`createEip155Reader`, `createSolanaRpcReader`, `createSuiGraphqlReader`). `adapter.createReader(url, { network })` makes a reader that refuses an RPC of another network. A read that fails throws, so a balance of zero always means zero.

To build a payment or a sweep you also need the contract behind an id. `anchorFromRegistry` from `@zkpay/sdk/mint` gives the one that `@zkpay/registry` lists for a network. It also finds a contract that is closed, because its payments stay. zkpay doesn't forward from every closed one, so before you pay, ask `isServed` from `@zkpay/registry` about the deployment. `adapter.checkAnchor(id, { reader })` checks the contract itself, so it also works for one that isn't listed. On Solana it takes your RPC's word for the code, on Sui only that the contract exists, so use `anchorFromRegistry` for one that is listed.

Each `/pay` is for a wallet or a checkout that sends the payment itself. Every family exposes the same four functions:

| Networks | Plan | Capability check | Send | Read the receipt |
| --- | --- | --- | --- | --- |
| EVM | `planPayment` | `detectAtomicCapability` | `sendPayment` | `decodePaymentReceipt` |
| Solana | `planPayment` | `detectAtomicCapability` | `sendPayment` | `decodePaymentReceipt` |
| Sui | `planPayment` | `detectAtomicCapability` | `sendPayment` | `decodePaymentReceipt` |

When sending fails with a `PaymentFailedError` or a `PaymentRefusedError`, nothing was paid. On Sui, the `cause.$kind` of a `PaymentFailedError` is `CongestedObjects` when too many payments used the contract at the same moment: plan the payment again, or send the coins straight to the payment address. After any other error from sending, look first whether the payment went through. With `signAndSend`, your app sends the Solana payment, so the SDK neither tries it again nor looks it up.

Each `/sweep` builds the call that makes the contract forward the money. `buildSweep` builds the transaction and never signs it, `simulateSweep` tries it without sending, and `readSweepOutcome` reads what really moved after you sent it. Always read the outcome: when the destination refuses the money, the contract keeps it and the transaction still succeeds. `computeProtocolFee` from `@zkpay/sdk` splits an amount into what the merchant gets and the fee, the same way on every network.

- `/evm/sweep` also has `buildDeployFactoryTx`, for a chain without the zkpay contract.
- `/solana/sweep` also has `toTransactionMessage`, which gives Kit the message to sign. `assetDetails[].tokenAccount` in `buildSweep` names a token account other than the associated one. A token sweep also opens the merchant's token account if there is none, and whoever sends it pays the rent for that, even when nothing is there to forward. So send it only when `simulateSweep` answers with something in `outcome.swept`. If you build the instructions yourself, `getCreateAssociatedTokenIdempotentInstruction` opens the account.
- `/sui/sweep` also has `buildImmutablePublishTx`. `buildSweep` takes at most 500 coins of an asset, the largest first, because a Sui transaction holds no more. It leaves coins of a single unit out while there are larger ones, because anyone could use them to stop the sweep. Sweep again for the rest. All assets go into one transaction, so one coin that can't move, for example because its issuer has blocked the merchant, stops the others too. Sweep them without it.
- `createSuiGrpcReader` from `/sui/grpc` takes a `historyUrl`, a Sui GraphQL URL. Full nodes drop old transactions, and `checkAnchor` needs the one that published the contract. The answer is checked against the full node's digest, so that URL doesn't have to be trusted.

## Docs

- [Get started](https://docs.zkpay.cc)
- [Amounts and networks](https://docs.zkpay.cc/amounts)
- [Webhooks](https://docs.zkpay.cc/webhooks)
- [Payment channels](https://docs.zkpay.cc/payment-channels)
- [API reference](https://docs.zkpay.cc/api)

## License

Apache-2.0. The contract bytes in the adapters stay under the BUSL-1.1 license of `zkpaycc/contracts`.
