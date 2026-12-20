# `@zkpay/family-evm`

zkpay v2 `eip155/1` family adapter (`SDK-03`, `D-33`, `D-163`, `D-174`).

## Root vs `./sweep` split (`D-174`)

- **Root entry (`@zkpay/family-evm`)**: 100% pure JS (`@noble/hashes` + `@zkpay/core`, zero `viem` and zero contract initcode bytes). Provides offline CREATE2 anchor verification, deposit derivation, EIP-55 address parsing/formatting, ERC-681 payment requests, plain-`fetch` JSON-RPC reader with Multicall3 batching, and the `D-111` 1-wei `eth_call` state-override destination check.
- **Sweep subpath (`@zkpay/family-evm/sweep`)**: Declares `viem` (`^2.58.14`) as an optional `peerDependency`. Exports `buildSweep` (`sweep` and `sweepMany`), `buildDeployFactoryTx` (single-transaction Nick's proxy deploy), `simulateSweep`, `computeEip155Fee`, and `ZKPAY_DEPOSIT_FACTORY_ABI`.

## License notice (`D-148`)

Source code in this package is licensed under Apache-2.0. Generated contract bytecode hashes and initcode under `src/schemes/` remain under the `zkpaycc/contracts` BUSL-1.1 license.
