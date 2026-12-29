# zkpay TypeScript SDK

zkpay is software for taking crypto payments. Your customer pays a contract that can only pay you, and zkpay never holds or controls the money.

These are its npm packages. To take payments, start with [`@zkpay/sdk`](packages/sdk/README.md).

| Package | What it is for |
| --- | --- |
| [`@zkpay/sdk`](packages/sdk/README.md) | Create payments, read them back and check webhooks. Holds the adapters for EVM chains, Solana and Sui |
| [`zkpay-recover`](packages/recover/README.md) | A command that moves the money of a payment to its merchant without any zkpay server |
| [`@zkpay/core`](packages/core/README.md) | Read and write payment ids, and what a chain adapter has to do |
| [`@zkpay/registry`](packages/registry/README.md) | The networks, assets, contracts and webhook signers that zkpay knows |

## Working on it

You need Node 26 and pnpm. All packages are ES modules only.

```bash
pnpm install
pnpm build
pnpm test
```

`pnpm test` also runs the test vectors of [`zkpaycc/spec`](https://github.com/zkpaycc/spec), which lie in [`spec-vectors`](spec-vectors/README.md). The type check and the linter read the built packages, so build before you run `pnpm typecheck` and `pnpm lint`.

These suites run against a real chain or browser. Without the program they need, the chain suites are skipped, and `ZKPAY_REQUIRE_ANVIL=1` or `ZKPAY_REQUIRE_SUI=1` makes them fail instead.

| Command | Needs |
| --- | --- |
| `pnpm --filter @zkpay/sdk --filter zkpay-recover test:anvil` | [Foundry](https://getfoundry.sh) |
| `pnpm --filter @zkpay/sdk --filter zkpay-recover test:localnet` | The [Sui CLI](https://docs.sui.io/getting-started/onboarding/sui-install) |
| `pnpm --filter @zkpay/core test:browser` | `pnpm --filter @zkpay/core exec playwright install` |

Four files or folders are generated. Change their source and run the command:

| Command | Writes | From |
| --- | --- | --- |
| `pnpm gen:openapi-types` | `packages/sdk/src/api/types.gen.ts` | `https://api.zkpay.cc/v2/openapi.json` (or `--from ../app/apps/api/openapi.json`) |
| `pnpm gen:registry-types` | `packages/registry/src/types.gen.ts` | `spec-vectors/registry-schema` |
| `pnpm gen:schemes` | `packages/sdk/src/{evm,solana,sui}/schemes` | A checkout of `zkpaycc/contracts` at the scheme's commit in `packages/sdk/schemes.lock` |
| `pnpm gen:solana-client` | `packages/sdk/src/solana/generated` | `packages/sdk/src/solana/idl/zkpay.json` |

The commit of `eip155-1` is older than the file layout that `gen:schemes` reads, so its files can only be generated from the next EVM contract.

## Releases

A pull request that changes a package brings a changeset (`pnpm changeset`).

Versioning policy (synchronized starting at `2.4.0`):
- All four packages (`@zkpay/core`, `@zkpay/registry`, `@zkpay/sdk`, `zkpay-recover`) share `x.y.0` on coordinated releases.
- **Single-package update:** increment only that package's patch version (e.g. `2.4.0` -> `2.4.1`, `2.4.2`, ...).
- **All-package update:** increment the minor version across all four packages together (e.g. `2.4.x` -> `2.5.0`, `2.6.0`, ...).

`publish.yml` starts from a signed tag on `main` whose CI passed. It builds and packs the packages without any npm rights, then stages the tarballs on npm with provenance. Nothing is public until a person approves it with 2FA. A version such as `3.0.0-next.1` goes to the tag `next`, every other one to `latest`.

## License

Apache-2.0, see [LICENSE](LICENSE). The contract bytes in `packages/sdk/src/{evm,solana,sui}/schemes` stay under the BUSL-1.1 license of `zkpaycc/contracts`.
