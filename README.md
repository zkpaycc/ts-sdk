# zkpay TypeScript SDK

zkpay is software for taking crypto payments. Your customer pays a contract that can only pay you, and zkpay never holds or controls the money.

This repo holds its npm packages. To take payments, start with [`@zkpay/sdk`](packages/sdk/README.md).

## Install

```sh
npm install @zkpay/sdk
```

It needs Node.js 26 or newer.

## Create a payment

With a zkpay account (`apiKey`), payments go to your active destination from the dashboard. Without an account, leave out `apiKey` and pass `destination` on each payment:

```ts
import { createZkpay, parseAssetAmount } from '@zkpay/sdk';

const zkpay = createZkpay();

const { payment, checkoutUrl } = await zkpay.createPayment({
  network: 'base-sepolia',
  asset: 'USDC',
  amount: parseAssetAmount('10.00', 'base-sepolia', 'USDC'),
  destination: '0x1111111111111111111111111111111111111111',
});
```

Save `payment.id`, send the customer to `checkoutUrl`, and ship when a [webhook](https://docs.zkpay.cc/webhooks) says that the payment is paid. The testnets are open today, mainnet is soon.

## Packages

| Package | What it does |
| --- | --- |
| [`@zkpay/sdk`](packages/sdk/README.md) | Creates payments, checks whether they are paid and verifies webhooks |
| [`@zkpay/checkout`](packages/checkout/README.md) | Opens the checkout from your site, follows a payment live, and shows pay buttons and payment addresses |
| [`zkpay-recover`](packages/recover/README.md) | Makes the contract forward a payment to its merchant, without any zkpay server |
| [`@zkpay/chains`](packages/chains/README.md) | Chain adapters, light readers, pure-JS helpers, and optional payment/sweep builders |
| [`@zkpay/core`](packages/core/README.md) | Reads and writes payment ids, and defines the interface of a chain adapter |
| [`@zkpay/registry`](packages/registry/README.md) | Lists the networks, assets, contracts and webhook signers that zkpay knows |

## Docs

- [Get started](https://docs.zkpay.cc)
- [Checkout and embed](https://docs.zkpay.cc/checkout-and-embed)
- [Webhooks](https://docs.zkpay.cc/webhooks)
- [API reference](https://docs.zkpay.cc/api)

## Work on this repo

You need Node.js 26 and pnpm.

```sh
pnpm install
pnpm build
pnpm test
```

The type check and the linter read the built packages, so build before you run `pnpm typecheck` and `pnpm lint`. `pnpm test` also runs the test vectors of [`zkpaycc/spec`](https://github.com/zkpaycc/spec), copied to [`spec-vectors`](spec-vectors/README.md).

These suites run against a real chain or browser. Without the program they need, the chain suites are skipped, and `ZKPAY_REQUIRE_ANVIL=1` or `ZKPAY_REQUIRE_SUI=1` makes them fail instead.

| Command | Needs |
| --- | --- |
| `pnpm --filter @zkpay/chains --filter zkpay-recover test:anvil` | [Foundry](https://getfoundry.sh) |
| `pnpm --filter @zkpay/chains --filter zkpay-recover test:localnet` | The [Sui CLI](https://docs.sui.io/getting-started/onboarding/sui-install) |
| `pnpm --filter @zkpay/core test:browser` | `pnpm --filter @zkpay/core exec playwright install` |

Some files are generated. Change their source and run the command:

| Command | Writes | From |
| --- | --- | --- |
| `pnpm gen:openapi-types` | `packages/sdk/src/api/types.gen.ts` | `https://api.zkpay.cc/v2/openapi.json`, or a file with `--from <file>` |
| `pnpm gen:registry-types` | `packages/registry/src/types.gen.ts` | `spec-vectors/registry-schema` |
| `pnpm gen:schemes --scheme <scheme> --contracts <folder>` | `packages/chains/src/{evm,solana,sui}/schemes` | A checkout of `zkpaycc/contracts` at the scheme's commit in `packages/chains/schemes.lock` |
| `pnpm gen:solana-client` | `packages/chains/src/solana/generated` | `packages/chains/src/solana/idl/zkpay.json` |

## Releases

A pull request that changes a package brings a changeset (`pnpm changeset`). When all packages are released together, they get the same new minor version. When one is released alone, only its patch version goes up.

`publish.yml` starts from a signed tag on `main` whose CI passed. It builds and packs the packages without any npm rights, then stages the tarballs on npm with provenance. Nothing is public until a person approves it with 2FA. A version such as `3.0.0-next.1` goes to the tag `next`, every other one to `latest`.

## Security

Please don't open a public issue. [SECURITY.md](SECURITY.md) says where to write.

## License

Apache-2.0, see [LICENSE](LICENSE). The contract bytes in `packages/chains/src/{evm,solana,sui}/schemes` stay under the BUSL-1.1 license of `zkpaycc/contracts`.
