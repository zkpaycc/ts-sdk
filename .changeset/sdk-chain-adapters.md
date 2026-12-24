---
"@zkpay/sdk": minor
"zkpay-recover": patch
---

The EVM, Solana and Sui adapters are now part of `@zkpay/sdk`. Import them from `@zkpay/sdk/evm`, `@zkpay/sdk/solana` and `@zkpay/sdk/sui`, the sweep builders from the `sweep` subpath of each, and the Sui gRPC reader from `@zkpay/sdk/sui/grpc`. `viem`, `@solana/kit` and `@mysten/sui` are optional peer dependencies that only the `sweep` and `grpc` subpaths load.

`@zkpay/family-evm`, `@zkpay/family-solana` and `@zkpay/family-sui` get no more releases. To move, replace `@zkpay/family-<name>` with `@zkpay/sdk/<name>`. The exports are the same, except that the `FAMILY_*_PACKAGE_NAME` constants are gone. Move every import at once: an adapter refuses a `VerifiedAnchor` made by another installed copy of `@zkpay/core`.
