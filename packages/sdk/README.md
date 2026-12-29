# `@zkpay/sdk`

Take crypto payments that go straight to your wallet. The SDK creates each payment on your own server, so zkpay can never change where the money goes.

```sh
npm install @zkpay/sdk
```

It needs Node.js 26 or newer, and no chain library.

## Create a payment

```ts
import { createZkpay, parseAssetAmount } from '@zkpay/sdk';

const zkpay = createZkpay({
  destinations: { evm: '0x1111111111111111111111111111111111111111' },
});

const { payment, checkoutUrl } = await zkpay.createPayment({
  network: 'base-sepolia',
  asset: 'USDC',
  amount: parseAssetAmount('10.00', 'base-sepolia', 'USDC'),
  returnOn: 'detected',
  autoRedirectSeconds: 5,
  redirectUrl: 'https://shop.example/thanks',
  cancelUrl: 'https://shop.example/cart',
});
```

Save `payment.id` in your database, then send the customer to `checkoutUrl` (or launch it in a popup with `@zkpay/checkout`). Every call creates a new payment with its own address, so if you lose the id, you cannot tell what the customer paid for.

`returnOn: 'detected'` enables Fast Return so buyers can return to `redirectUrl` once the full amount is seen on chain (`autoRedirectSeconds` defaults to `5` when unset, `0` disables automatic redirect), and `cancelUrl` links back to your cart before payment. Fulfillment must still wait for `payment.confirmed` or `isPaid`.

For a reusable customer deposit channel (`per_customer`), call `getOrCreateChannel` with an `apiKey` and your customer `referenceId`:

```ts
const channel = await zkpay.getOrCreateChannel({
  network: 'base-sepolia',
  asset: 'USDC',
  referenceId: 'customer:alice',
});
```

`getOrCreateChannel` sends `reuse_channel: true` and verifies the returned channel id, active destination, and deposit address locally.

With an `apiKey`, `referenceId: 'ORD-4411'` puts your own label on the payment. It shows in the dashboard and never changes the payment.

The SDK sends a failed request again with the same payment, so a network error never creates a second one. If there is still no clear answer, `createPayment` throws a `TransportError`. The payment can exist then, so look for it with `getPayment(error.paymentId)` before you create another one.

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

Only the testnets are open for payments today. `createPayment` on another network throws and lists the ones that are open.

`network` also takes the CAIP-2 id that the API returns in `payment.network`, such as `eip155:84532`. `asset` is required. A symbol that the network does not have throws and lists the ones it has.

## Amounts

Every wire amount is in the asset's smallest unit, as a string of digits or a `bigint`. `createPayment` never converts decimals silently and refuses a decimal point or a JavaScript number. Use `parseAssetAmount` and `formatAssetAmount` when converting to or from human decimal strings using registry decimals:

```ts
import { formatAssetAmount } from '@zkpay/sdk';

parseAssetAmount('10.00', 'base', 'USDC'); // '10000000'
parseAssetAmount('10.00', 'bnb', 'USDC'); // '10000000000000000000'
formatAssetAmount('10000000', 'base', 'USDC'); // '10.00'
```

| You want | `amount` |
| --- | --- |
| 10 USDC on Base, Ethereum, Solana or Sui (6 decimals) | `'10000000'` |
| 10 USDC on BNB Smart Chain (18 decimals) | `'10000000000000000000'` |
| 0.01 ETH (18 decimals) | `'10000000000000000'` |

The same token can have other decimals on another network, so look at each network you use. `zkpay.getAsset('bnb', 'USDC').decimals` returns 18.

An amount in the wrong unit is often tiny. The API answers a payment that is too small to be forwarded on its own with a warning, `below_sweep_threshold`. It is in `payment.warnings`, and the SDK writes it to your `logger`.

Leave `amount` out to accept any amount, any number of times. Each arrival then sends a `payment.confirmed` webhook.

## Check whether it is paid

```ts
import { isDetectedInFull, isPaid } from '@zkpay/sdk';

const status = await zkpay.getPayment(payment.id);
if (isPaid(status)) {
  await shipOnce(status.id);
}
```

`isPaid` is true once the payment is confirmed on chain, also when it came late or was too much. It is also true when the payment is a little short but within the tolerance of your account (`amount_status` is then `paid_within_tolerance`). `isDetectedInFull` is true for one-time payments once confirmed plus pending transfers cover the required amount within tolerance — useful for checkout UX and Fast Return, never for fulfillment.

It is always false for a payment channel (`per_customer`) or any payment without an amount. Use per-transfer webhooks there.

## Handle a webhook

Decide what an event means in one place:

```ts
import type { WebhookEvent } from '@zkpay/sdk';

const checks = {
  isMyPayment: (id: string) => savedPaymentIds.has(id),
  expectedMerchantId: process.env.ZKPAY_MERCHANT_ID ?? '',
};

async function handleEvent({ type, data }: WebhookEvent): Promise<void> {
  if (type === 'payment.confirmed' && data.payment && isPaid(data.payment)) {
    await shipOnce(data.payment.id);
  }
}
```

`payment.seen` and `payment.partial` are signed too, so a verified webhook alone does not mean that you were paid.

`isMyPayment` gets a payment id and returns `true` only if you saved it when you created the payment. It can be async. Anything but `true` is refused, so return `rows.length > 0` and not `rows`. It is required, because anyone can create a payment to your wallet, and zkpay signs the webhooks for that one too.

`expectedMerchantId` is the `id` of your account. `GET /v2/merchants/me` returns it to a signed-in dashboard session, not to an API key. Events without a payment need it. One of them is `webhook.ping`, which zkpay sends when you add the endpoint in the dashboard. Without a 2xx answer to the ping, the endpoint is not saved. Leave the option out if you only use `webhookUrl` without an account.

Pass the exact bytes you received, before anything parses them, and the request headers. This works in Next.js, Hono, Cloudflare Workers and anything else with a standard `Request`:

```ts
async function handleWebhook(request: Request): Promise<Response> {
  const { event } = await zkpay.verifyWebhook(await request.text(), request.headers, checks);
  await handleEvent(event);
  return new Response(null, { status: 204 });
}
```

In Express, use `express.raw`, because `express.json` changes the body:

```ts
app.post('/webhooks/zkpay', express.raw({ type: 'application/json' }), async (req, res) => {
  const { event } = await zkpay.verifyWebhook(req.body, req.headers, checks);
  await handleEvent(event);
  res.sendStatus(204);
});
```

Webhooks can arrive more than once and in another order than they were sent:

- Ship once for each payment id. For a payment that can be paid many times, count each `payment.confirmed` once by the `webhookId` that `verifyWebhook` returns.
- If you keep a copy of a payment's status, save its `sequence` too, and replace the copy only with a payment whose `sequence` is equal or higher. This also holds for what `getPayment` returns. Never skip a `payment.confirmed` because of its `sequence`.

To compare the payment with your own record as well, add `expected: { network: 'base-sepolia', asset: 'USDC', amount: '10000000' }` to the checks. A term you leave out is not checked.

A failed check throws a `WebhookVerificationError` with a `code`. The signers ship with the package and are never fetched, so upgrade when a release announces a new one.

## Options

Everything is set once, in `createZkpay`. Only `destinations` is required. A mistake in one of them throws right there and not at the first payment.

| Option | What it does |
| --- | --- |
| `destinations` | The wallets that receive your money: `evm`, `solana`, `sui`. Use a cold wallet or a multisig, not the wallet you sign in to the dashboard with |
| `apiKey` | A `zk_test_` or `zk_live_` key. Payments then show in your dashboard and in `listPayments()`. Without one they are anonymous, with strict limits per IP |
| `rpcs` | Your own RPC endpoints, such as `{ base: 'https://...' }`. Other networks use public ones |
| `logger` | Gets warnings, for example `console`. It never gets keys, payloads or webhook bodies |
| `timeoutMs`, `fetch` | For requests to the zkpay API |
| `baseUrl`, `checkoutOrigin`, `webhookSigners`, `webhookEnvironment` | For a zkpay you host yourself |
| `snapshot`, `anchorOverrides`, `adapters` | For local chains and chains the SDK does not include |

An exchange deposit address works as a destination only if the exchange needs no memo or tag.

To change a wallet, put the new one first and keep the old one: `evm: [newWallet, oldWallet]`. New payments go to the first. Payments to the others still count as yours, so their webhooks and `getPayment` go on working.

Public RPCs are fine for `checkDestination`. Before you ship something valuable on the strength of `readDeposit`, set your own: a dishonest RPC can report money that is not there.

## Errors

Every error extends `ZkpayError` and has a `code`.

| Class | When |
| --- | --- |
| `SdkConfigError`, `AmountError`, `AddressError` | An option, an amount or an address is wrong. The message says what to write instead |
| `UnsupportedAnchorError` | The network is not open for payments |
| `DestinationRefusedError` | Your wallet cannot take the network's own coin. Only checked when you set an RPC for the network |
| `ZkpayApiError` | The API refused the request. It has `status`, `code`, `param` and `requestId` |
| `TransportError` | No usable answer came back, from the API or from an RPC |
| `DestinationMismatchError` | A payment is not yours, or not the one you asked for. `field` names what differs. Don't show its address to anybody |
| `WebhookVerificationError` | A webhook did not pass a check |
| `WrongNetworkError`, `RpcError`, `BalanceUnreadableError` | An RPC serves another network, refused the request, or did not return a balance |

## Check things yourself

- `checkDestination(network)` asks the chain whether your wallet can take the network's own coin. `checkDestination(network, address)` asks it for another wallet.
- `assertOwnId(id)` throws unless the id is intact and pays one of your destinations.
- `readDeposit(id)` reads what a deposit address holds, from the chain and not from zkpay. It counts only what is final, which takes about 15 minutes on Ethereum, two on Base, and seconds elsewhere.
- `createPaymentId(params)` creates a payment id without telling zkpay. It makes no network call.
- `parsePayment(id, answer)` reads a payment that you fetched without `createZkpay`, for example in a browser. Give it the JSON of `GET /v2/payments/{id}`. It throws unless every field is there and agrees with the id.

The SDK checks every payment the API returns the same way. It must be the one you asked for, and its network, asset, amount, destination and deposit address must match its id. In `listPayments()`, payments that fail the check are not in `data` but in `unverified`, with the reason. `parsePayment` knows neither your wallets nor the deposit address, so check those two yourself before you show an address.

## Any token

zkpay watches and sweeps each network's own coin, USDC and USDT. For another token, create the id with `createPaymentId`, then watch and sweep it yourself, for example with `zkpay-recover`:

```ts
const { id } = await zkpay.createPaymentId({
  network: 'base-sepolia',
  asset: { address: '0x4200000000000000000000000000000000000006', decimals: 18 },
  amount: '500000000000000000', // 0.5
});
const { balances } = await zkpay.readDeposit(id);
```

On Solana, add `standard: 'spl'` or `standard: 'token-2022'`, because the token program is part of the id. `readSolanaTokenStandard` from `@zkpay/sdk/solana` asks the chain which one a mint has.

## Other entries

- `@zkpay/sdk/mint`: `mintId` creates an id for any destination, with no HTTP code, for browsers and points of sale. `resolveNetwork`, `resolveAsset` and `anchorFromRegistry` look up what goes into it.
- `@zkpay/sdk/webhooks`: `verifyWebhook` alone, for small receivers. It checks everything but the deposit address.
- `@zkpay/sdk/testing`: `signTestEvent` and `createWebhookFixtures`, for your webhook tests.

## Chain adapters

Merchants do not need these directly. Wallets, explorers, sweepers and recovery tools do. An adapter root loads no chain library. The subpaths in the last column do, so install that library next to the SDK to use them.

| Networks | Root | Subpaths and the library they need |
| --- | --- | --- |
| EVM | `@zkpay/sdk/evm` | `@zkpay/sdk/evm/sweep` needs `viem` |
| Solana | `@zkpay/sdk/solana` | `@zkpay/sdk/solana/sweep` needs `@solana/kit` |
| Sui | `@zkpay/sdk/sui` | `@zkpay/sdk/sui/sweep` and `@zkpay/sdk/sui/grpc` need `@mysten/sui` |

Each root exports its adapter (`eip155Adapter`, `solanaAdapter`, `suiAdapter`), `schemeConstants`, helpers for addresses, and a `fetch` reader (`createEip155Reader`, `createSolanaRpcReader`, `createSuiGraphqlReader`). `adapter.createReader(url, { network })` makes a reader that refuses an RPC of another network. A read that fails throws, so a balance of zero always means zero.

Each `/sweep` exports three functions. `buildSweep` builds the transaction and never signs it, and `simulateSweep` tries it without sending. After you sent it, `readSweepOutcome` says what really moved, from the records that the contract wrote. Use it before you report a sweep as done: when the destination refuses the money, the contract keeps it and the transaction still succeeds.

- `evm/sweep` also has `buildDeployFactoryTx`, for a chain without the zkpay contract, and `computeEip155Fee`, which splits an amount into what the merchant gets and the fee.
- `solana/sweep` also has `toTransactionMessage`, which gives Kit the message to sign. `buildSweep` takes `assetDetails[].tokenAccount` to sweep another token account of the deposit instead of its associated one.
- `sui/sweep` also has `buildImmutablePublishTx` and `buildCreateRegistryTx`. `buildSweep` takes at most 500 coins of an asset, the largest first, because a transaction on Sui holds no more. A deposit with more coins needs another sweep. `pickSuiSweepCoins` picks the same ones.
- `deriveSuiDepositRaw` from `@zkpay/sdk/sui` gives the address of a deposit from its parts.
- `createSuiGrpcReader` takes a `historyUrl`, a Sui GraphQL URL. Fullnodes prune old transactions, and `checkAnchor` needs the one that published the package. The reader checks the answer against the digest from the fullnode, so `historyUrl` does not have to be trusted.

## License

Apache-2.0. The contract bytes in the adapters stay under the BUSL-1.1 license of `zkpaycc/contracts`.
