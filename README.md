# zkpay TypeScript SDK (v2)

zkpay is software for taking crypto payments. Your customer pays a contract that can only pay you, and zkpay never holds or controls the money.

This repo holds the merchant SDK with its chain adapters, the libraries it is built on, and the recovery command that works without zkpay, as one pnpm workspace.

## Packages

| Package | Path | Role |
| --- | --- | --- |
| `@zkpay/core` | `packages/core` | Payment id codec, bech32m text layer, `parse(input)`, digest, payment ref, CAIP mapping, error types, and `FamilyAdapter` interface |
| `@zkpay/registry` | `packages/registry` | Hash-pinned registry snapshot (`SNAPSHOT_SHA256`, `SPEC_REF`) and keyless fallback RPC hints (`./public-rpcs`) |
| `@zkpay/sdk` | `packages/sdk` | Merchant SDK: local minting (`./mint`), webhook verification (`./webhooks`), the typed API client, and the chain adapters (`./evm`, `./solana`, `./sui`) with their sweep builders (`./evm/sweep`, `./solana/sweep`, `./sui/sweep`) and the Sui gRPC reader (`./sui/grpc`) |
| `zkpay-recover` | `packages/recover` | Permissionless recovery CLI requiring no zkpay server |

## Toolchain and Build System

- **Runtime**: Node.js `>= 26` (`.nvmrc` pinned to `26`), `pnpm@12.30.1`.
- **Output format**: ESM-only (`"type": "module"`, no CommonJS build, `sideEffects: false`).
- **Bundler**: `tsdown` `0.23.11` (configured with `dts: false` so JavaScript bundles come from `tsdown` and `.d.ts` declarations are emitted strictly by TypeScript `7.1.2` via `tsc -p tsconfig.build.json --emitDeclarationOnly`, per `D-153`).
- **TypeScript**: Side-by-side TypeScript `7.1.2` (`@typescript/native`) for typechecking and shipped declarations, with TypeScript `6.0.2` (`@typescript/typescript6`) solely for `typescript-eslint` `8.76.0` (`strictTypeChecked`).
- **Verification**: `publint` (`0.3.25`), `@arethetypeswrong/cli` (`0.18.6`, `--profile esm-only`), `size-limit` (`14.3.0`), `tools/check-tsconfigs.ts`, and `tools/check-packaging.ts`.

## Versioning and Releases

- Managed per package with Changesets (`@changesets/cli` `3.2.0`).
- Releases run exclusively in `.github/workflows/publish.yml` from **signed git tags** via npm Trusted Publishing over OIDC (`--provenance`, zero `NPM_TOKEN` secret), gated on passing CI for the tagged commit.
- Dist-tag policy: prereleases (`-next.N`) publish under `--tag next` until v2.0 mainnet launch (`OPS-15`); stable releases publish under `latest`.

## License

All TypeScript sources and packages in this repository are licensed under the **Apache License, Version 2.0** (see [LICENSE](LICENSE)).

**Contract artifact notice (`D-148`)**: Generated contract bytecode and deployment artifacts committed under `packages/sdk/src/{evm,solana,sui}/schemes/` originate from `zkpaycc/contracts` and remain subject to the contracts repository license (`BUSL-1.1` with canonical-deployment and permissionless-recovery grants).
