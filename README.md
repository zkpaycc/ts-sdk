# zkpay TypeScript SDK (v2)

pnpm workspace hosting the zkpay v2 protocol libraries, family adapters, merchant SDK, and permissionless recovery CLI.

## Packages

| Package | Path | Role |
| --- | --- | --- |
| `@zkpay/core` | `packages/core` | Payment id codec, bech32m text layer, `parse(input)`, digest, payment ref, CAIP mapping, error types, and `FamilyAdapter` interface |
| `@zkpay/registry` | `packages/registry` | Hash-pinned registry snapshot (`SNAPSHOT_SHA256`, `SPEC_REF`) and keyless fallback RPC hints (`./public-rpcs`) |
| `@zkpay/family-evm` | `packages/family-evm` | Pure-JS `eip155/1` derivation, offline anchor check, ERC-681, balances; sweep calldata on `./sweep` (optional peer `viem`) |
| `@zkpay/family-solana` | `packages/family-solana` | Pure-JS `solana/1` PDA/ATA derivation, ProgramData anchor check, balances; sweep builder on `./sweep` (optional peer `@solana/kit`) |
| `@zkpay/family-sui` | `packages/family-sui` | Pure-JS `sui/1` derivation, GraphQL reads, `sui:pay`; optional `./grpc` and `./sweep` (optional peer `@mysten/sui`) |
| `@zkpay/family-ton` | `packages/family-ton` | `tvm/1` StateInit derivation, UQ formatting, balances; sweep messages on `./sweep` (optional peers `@ton/ton`, `@ton/crypto`) |
| `@zkpay/family-near` | `packages/family-near` | `near/1` `0u` derivation, global-code check, balances; sweep actions on `./sweep` (optional peer `near-api-js`) |
| `@zkpay/family-tron` | `packages/family-tron` | Pure-JS `tron/1` `0x41` CREATE2 derivation, base58check, masked-runtime anchor check; sweep on `./sweep` (optional peer `tronweb`) |
| `@zkpay/sdk` | `packages/sdk` | Single-entrypoint merchant SDK auto-wiring launched pure-JS family roots, local minting (`./mint`), zero-`viem` webhook verification (`./webhooks`), and typed API client |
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

**Contract artifact notice (`D-148`)**: Generated contract bytecode and deployment artifacts committed under `packages/family-*/src/schemes/` originate from `zkpaycc/contracts` and remain subject to the contracts repository license (`BUSL-1.1` with canonical-deployment and permissionless-recovery grants).
