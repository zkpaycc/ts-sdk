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
  amount: '25.00',
});
```

Save `payment.id` with your order, then send the customer to `checkoutUrl`. To offer several networks, use `createOrder`. It returns `{ order, checkoutUrl }`:

```ts
const shop = createZkpay({
  destinations: {
    evm: '0x1111111111111111111111111111111111111111',
    solana: 'GthHv5Dkk15SvJVU1uPhChJDwSEQKpqkqzkgNouJQC2m',
  },
});

const { order, checkoutUrl } = await shop.createOrder({
  orderId: 'ORD-4411',
  networks: ['base-sepolia', 'solana-devnet'],
  asset: 'USDC',
  amount: '25.00',
});
```

| Networks | Destination |
| --- | --- |
| `ethereum`, `base`, `bnb`, `sepolia`, `base-sepolia`, `bnb-testnet` | `evm` |
| `solana`, `solana-devnet` | `solana` |
| `sui`, `sui-testnet` | `sui` |

`network` also takes the CAIP-2 id that the API returns in `payment.network`, such as `eip155:84532`.

An amount is a decimal string or a `bigint` in the asset's smallest unit, never a JavaScript number. Leave `asset` out for the network's own coin, and `amount` out to accept any amount.

Only the testnets are open for payments today. `createPayment` on a mainnet throws and lists the networks that are open.

## Options

Everything is set once, in `createZkpay`. Only `destinations` is required.

| Option | What it does |
| --- | --- |
| `destinations` | The wallets that receive your money: `evm`, `solana`, `sui`. Use a cold wallet or a multisig, not the wallet you sign in to the dashboard with |
| `apiKey` | A `zk_test_` or `zk_live_` key. Payments then show in your dashboard and in `listPayments()`. Without one they are anonymous, with strict limits per IP |
| `orderSecret` | At least 32 bytes that stay on your server. Retrying the same `orderId` with the same terms then gives the same payment id. Without it, every call gives a new one |
| `rpcs` | Your own RPC endpoints, such as `{ base: 'https://...' }`. Other networks use public ones |
| `timeoutMs`, `fetch`, `logger` | Transport settings |
| `baseUrl`, `checkoutOrigin`, `webhookSigners`, `webhookEnvironment` | For a zkpay you host yourself |
| `snapshot`, `anchorOverrides`, `adapters` | For local chains and chains the SDK does not include |

Public RPCs are fine for `checkDestination`. Before you ship something valuable on the strength of `readDeposit`, set your own: a dishonest RPC can report money that is not there.

An exchange deposit address works as a destination only if the exchange needs no memo or tag.

## Handle a webhook

```ts
const { event, webhookId } = await zkpay.verifyWebhook(rawBody, request.headers, {
  expectedPaymentId: async (id) => (await orders.findByPaymentId(id)) !== null,
  expected: { network: 'base-sepolia', asset: 'USDC', amount: '25.00' }, // optional
});
```

A term you leave out of `expected` is not checked. A decimal `amount` needs `asset` too. Pass the exact bytes you received. A failed check throws `WebhookVerificationError` with a `code`. The signers ship with the package and are never fetched, so upgrade when a release announces a new one.

## Check things yourself

- `checkDestination(network)` asks the chain whether your wallet can take the network's own coin.
- `assertOwnId(id)` throws unless the id is intact and pays one of your destinations.
- `readDeposit(id)` reads what a deposit address holds, from the chain and not from zkpay.
- `mintId(params)` creates a payment id without telling zkpay. It makes no network call.

The SDK checks every id the API returns the same way and throws `DestinationMismatchError` when one does not match. If you call the HTTP API without the SDK, decode each id and check its destination yourself.

## Any token

zkpay watches and sweeps each network's own coin, USDC and USDT. For another token, create the id with `mintId`, then watch and sweep it yourself, for example with `zkpay-recover`:

```ts
const { id } = await zkpay.mintId({
  network: 'base-sepolia',
  asset: { address: '0x4200000000000000000000000000000000000006', decimals: 18 },
  amount: '0.5',
});
const { balances } = await zkpay.readDeposit(id);
```

## Other entries

- `@zkpay/sdk/mint`: `mintId` and `anchorFromRegistry` with no HTTP code, for browsers and points of sale.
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
