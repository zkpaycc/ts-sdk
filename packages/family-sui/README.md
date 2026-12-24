# `@zkpay/family-sui`

Pure-JS `sui/1` family adapter (`SDK-07`, `D-50`, `D-91`, `D-132`, `D-157`, `D-166`, `D-174`).

## Exports

- **Root (`@zkpay/family-sui`)**: zero `@mysten/sui` dependency (`@noble/hashes` Blake2b-256 + `@scure/base` + plain `fetch` Sui GraphQL reader). Provides `suiAdapter`, `deriveSuiDepositRaw`, `patchMoveModuleSelfAddress`, `verifyPublishedSuiPackage`, `schemeConstants`, `createSuiGraphqlReader`, `parseSuiAddress`, `formatSuiAddress`, `chainIdentifierToNetworkRef`, and `formatSuiPayNonce`.
- **`@zkpay/family-sui/sweep`** (optional peer `@mysten/sui@^3.2.0`): PTB builders for `sweep_coins<T>` and full-balance root-reading `sweep_balance<T>` passing `&FreezeList` (`0xcf`) and `&AccumulatorRoot` (`0xacc`), `buildImmutablePublishTx`, `buildCreateRegistryTx` (run it once the package is on chain; it sets the scheme treasury), `simulateSweep`, and `computeSuiFee`.
- **`@zkpay/family-sui/grpc`** (optional peer `@mysten/sui@^3.2.0`): `createSuiGrpcReader` implementing `SuiReader` over `SuiGrpcClient`. Fullnodes prune old transactions, and `checkAnchor` needs the one that published the package. Pass `historyUrl` (a Sui GraphQL URL) to read it from there when the fullnode cannot return it, for example because it pruned it. The reader checks it against the digest from the fullnode, so `historyUrl` does not have to be trusted.

## License

Apache-2.0. Generated Move module bytes under `src/schemes/` stay under the `zkpaycc/contracts` BUSL-1.1 license (`D-148`).
