# `@zkpay/chains`

Chain adapters, light readers, pure-JS helpers, and optional payment/sweep builders for zkpay's launch families (`eip155`, `solana`, `sui`).

## Subpaths

| Subpath | Peer dependency | Contents |
| --- | --- | --- |
| `@zkpay/chains` | none | `DEFAULT_LAUNCH_ADAPTERS`, `eip155Adapter`, `solanaAdapter`, `suiAdapter`, and chain reader/object types |
| `@zkpay/chains/evm` | none | Pure-JS EVM adapter, ABI, event topics, address/deposit/destination helpers, and `fetch`-based reader |
| `@zkpay/chains/evm/pay` | `viem` | `detectAtomicCapability`, `planPayment`, `sendPayment`, `decodePaymentReceipt` |
| `@zkpay/chains/evm/sweep` | `viem` | `buildSweep`, `simulateSweep`, `readSweepOutcome`, `buildDeployFactoryTx` |
| `@zkpay/chains/solana` | none | Pure-JS Solana adapter, PDA/program/rent/log helpers, and `fetch`-based reader |
| `@zkpay/chains/solana/pay` | `@solana/kit` | `detectAtomicCapability`, `planPayment`, `sendPayment`, `decodePaymentReceipt` |
| `@zkpay/chains/solana/sweep` | `@solana/kit` | `buildSweep`, `simulateSweep`, `readSweepOutcome` |
| `@zkpay/chains/sui` | none | Pure-JS Sui adapter, deposit/registry/coin-type/BCS event helpers, and GraphQL reader |
| `@zkpay/chains/sui/pay` | `@mysten/sui` | `detectAtomicCapability`, `planPayment`, `sendPayment`, `decodePaymentReceipt` |
| `@zkpay/chains/sui/sweep` | `@mysten/sui` | `buildSweep`, `simulateSweep`, `readSweepOutcome`, `buildCreateRegistryTx`, `buildImmutablePublishTx` |
| `@zkpay/chains/sui/grpc` | `@mysten/sui` | `createSuiGrpcReader` with failover endpoints and optional GraphQL history fallback |
