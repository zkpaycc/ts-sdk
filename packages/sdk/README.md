# `@zkpay/sdk`

Take crypto payments that go straight to your wallet. The SDK creates each payment on your own server, so zkpay can never change where the money goes.

```sh
npm install @zkpay/sdk
```

It needs Node.js 26 or newer, and no chain library.

## Create a payment

```ts
import { createZkpay } from '@zkpay/sdk';

const zkpay = createZkpay({
  destinations: { evm: '0x1111111111111111111111111111111111111111' },
});

const { payment, checkoutUrl } = await zkpay.createPayment({
  network: 'base-sepolia',
  asset: 'USDC',
  amount: '10000000', // 10 USDC
});
```

Save `payment.id` in your database, then send the customer to `checkoutUrl`. Every call creates a new payment with its own address, so if you lose the id, you cannot tell what the customer paid for. The SDK retries a failed request with the same payment, so a network error never creates a second one.

With an `apiKey`, `referenceId: 'ORD-4411'` puts your own label on the payment. It shows in the dashboard and never changes the payment.

| Networks | Destination |
| --- | --- |
| `ethereum`, `base`, `bnb`, `sepolia`, `base-sepolia`, `bnb-testnet` | `evm` |
| `solana`, `solana-devnet` | `solana` |
| `sui`, `sui-testnet` | `sui` |

`network` also takes the CAIP-2 id that the API returns in `payment.network`, such as `eip155:84532`.

## Amounts

Every amount is in the asset's smallest unit, as a string of digits or a `bigint`. The SDK never converts it, and refuses a decimal point or a JavaScript number.

| You want | `amount` | Decimals |
| --- | --- | --- |
| 10 USDC on Base, Ethereum, Solana or Sui | `'10000000'` | 6 |
| 10 USDC on BNB Smart Chain | `'10000000000000000000'` | 18 |
| 0.01 ETH | `'10000000000000000'` | 18 |

The same token can have different decimals on another network, so check them for each network you use.

`asset` is required. Use a symbol, such as `'USDC'`, or `'ETH'`, `'BNB'`, `'SOL'` and `'SUI'` for a network's own coin. On `bnb-testnet` that coin is `'tBNB'`, not `'BNB'`. A symbol the network does not have throws and lists the ones it has. Leave `amount` out to accept any amount, any number of times. Each arrival then sends a `payment.confirmed` webhook.

Only the testnets are open for payments today. `createPayment` on a mainnet throws and lists the networks that are open.

## Check whether it is paid

```ts
import { isPaid } from '@zkpay/sdk';

if (isPaid(await zkpay.getPayment(payment.id))) {
  await ship(payment.id);
}
```

`isPaid` is true once the payment is confirmed on chain, also when it came late or was too much. It is also true when the payment is a little short but within the tolerance of your account (`amount_status` is then `paid_within_tolerance`).

It is always false for a payment that can be paid many times: one without an amount, or one of kind `reusable` or `per_customer`, even with an amount. Use the webhook there.

## Options

Everything is set once, in `createZkpay`. Only `destinations` is required.

| Option | What it does |
| --- | --- |
| `destinations` | The wallets that receive your money: `evm`, `solana`, `sui`. Use a cold wallet or a multisig, not the wallet you sign in to the dashboard with |
| `apiKey` | A `zk_test_` or `zk_live_` key. Payments then show in your dashboard and in `listPayments()`. Without one they are anonymous, with strict limits per IP |
| `rpcs` | Your own RPC endpoints, such as `{ base: 'https://...' }`. Other networks use public ones |
| `timeoutMs`, `fetch`, `logger` | Transport settings |
| `baseUrl`, `checkoutOrigin`, `webhookSigners`, `webhookEnvironment` | For a zkpay you host yourself |
| `snapshot`, `anchorOverrides`, `adapters` | For local chains and chains the SDK does not include |

Public RPCs are fine for `checkDestination`. Before you ship something valuable on the strength of `readDeposit`, set your own: a dishonest RPC can report money that is not there.

An exchange deposit address works as a destination only if the exchange needs no memo or tag.

## Handle a webhook

Decide what an event means in one place:

```ts
import type { WebhookEvent } from '@zkpay/sdk';

const checks = {
  isMyPayment: (id: string) => payments.has(id),
  expectedMerchantId: process.env.ZKPAY_MERCHANT_ID,
};

async function handleEvent({ type, data }: WebhookEvent): Promise<void> {
  if (type === 'payment.confirmed' && data.payment && isPaid(data.payment)) {
    await shipOnce(data.payment.id);
  }
}
```

`payment.seen` and `payment.partial` are signed too, so a verified webhook alone does not mean that you were paid. The same webhook can arrive more than once, so ship once for each payment id. For a payment that can be paid many times, `isPaid` is always false: count each `payment.confirmed` once by its `webhookId`.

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

To compare the payment with your own record as well, add `expected: { network: 'base-sepolia', asset: 'USDC', amount: '10000000' }`. A term you leave out is not checked, and a name the SDK does not know throws `SdkConfigError`.

A failed check throws `WebhookVerificationError` with a `code`. The signers ship with the package and are never fetched, so upgrade when a release announces a new one.

## Check things yourself

- `checkDestination(network)` asks the chain whether your wallet can take the network's own coin.
- `assertOwnId(id)` throws unless the id is intact and pays one of your destinations.
- `readDeposit(id)` reads what a deposit address holds, from the chain and not from zkpay.
- `createPaymentId(params)` creates a payment id without telling zkpay. It makes no network call.

The SDK checks every payment the API returns the same way. It must be the one you asked for, and its network, asset, amount, destination and deposit address must match its id. Otherwise the call throws `DestinationMismatchError`, which names the `field`. If you call the HTTP API without the SDK, decode each id and check its destination yourself.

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

## Other entries

- `@zkpay/sdk/mint`: `mintId`, `anchorFromRegistry` and `resolveNetwork` with no HTTP code, for browsers and points of sale.
- `@zkpay/sdk/webhooks`: `verifyWebhook` alone, for small receivers.
- `@zkpay/sdk/testing`: `signTestEvent` and `createWebhookFixtures`, for your webhook tests.

## Chain adapters

Merchants do not need these directly. Wallets, explorers, sweepers and recovery tools do. An adapter root loads no chain library; the subpaths in the last column do, so install that library next to the SDK to use them.

| Family | Root | Subpaths and the library they need |
| --- | --- | --- |
| `eip155/1` | `@zkpay/sdk/evm` | `@zkpay/sdk/evm/sweep` needs `viem` |
| `solana/1` | `@zkpay/sdk/solana` | `@zkpay/sdk/solana/sweep` needs `@solana/kit` |
| `sui/1` | `@zkpay/sdk/sui` | `@zkpay/sdk/sui/sweep` and `@zkpay/sdk/sui/grpc` need `@mysten/sui` |

- Each root exports its adapter (`eip155Adapter`, `solanaAdapter`, `suiAdapter`), `schemeConstants`, the address and deposit derivation helpers, and a `fetch` reader (`createEip155Reader`, `createSolanaRpcReader`, `createSuiGraphqlReader`).
- Each `./sweep` exports `buildSweep` and `simulateSweep`. A builder never signs. `evm/sweep` also has `buildDeployFactoryTx`, and `sui/sweep` has `buildImmutablePublishTx` and `buildCreateRegistryTx`.
- `buildSweep` on Solana takes `assetDetails[].tokenAccount` to sweep another token account of the deposit instead of its ATA.
- `createSuiGrpcReader` takes a `historyUrl`, a Sui GraphQL URL. Fullnodes prune old transactions, and `checkAnchor` needs the one that published the package. The reader checks the answer against the digest from the fullnode, so `historyUrl` does not have to be trusted.

Up to 2.0.1 these adapters were the packages `@zkpay/family-evm`, `@zkpay/family-solana` and `@zkpay/family-sui`. Replace `@zkpay/family-<name>` with `@zkpay/sdk/<name>` in imports; the exports are the same except for the `FAMILY_*_PACKAGE_NAME` constants, which are gone.

## License

Apache-2.0. The contract bytes embedded in the adapters stay under the `zkpaycc/contracts` BUSL-1.1 license (`D-148`).
