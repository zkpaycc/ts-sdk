# `@zkpay/family-solana`

Pure-JS `solana/1` family adapter (`SDK-05`, `SOL-05`, `D-89`, `D-119`, `D-165`, `D-172`, `D-174`).

## Exports

- **Root (`@zkpay/family-solana`)**: zero `@solana/kit` dependency (`@noble/hashes` SHA-256 + `@scure/base` base58 + pure-JS Ed25519 curve check + plain `fetch` Solana JSON-RPC reader). Provides `solanaAdapter`, `deriveSolanaDepositPda`, `deriveSolanaAta`, `findProgramAddressSync`, `createProgramAddressSync`, `isOnEd25519Curve`, `verifyUpgradeableProgramAccounts`, `computeSolanaProgramHash`, `schemeConstants`, `createSolanaRpcReader`, `listDepositSignatures`, `parseSolanaLogLine`, `parseSolanaLogLines`, `parseSolanaAddress`, `formatSolanaAddress`, `encodeSolanaAssetTerm`, `decodeSolanaAssetTerm`, `decodeSolanaTokenAccount`, `computeSolanaFee`, and `computeFreshDestinationMinimum`.
- **`@zkpay/family-solana/sweep`** (optional peer `@solana/kit@^8.6.0`): Codama-generated `solana/1` instruction builders (`getSweepNativeInstruction`, `getSweepTokenInstruction`), `buildSweep` (builds v0 messages and instruction lists for `sweep_native` and `sweep_token`; `assetDetails[].tokenAccount` sweeps another token account of the deposit instead of its ATA), `buildHookExtrasUnion` (`D-165` deduplicated non-signer Token-2022 transfer-hook extra accounts, capped at 20), and `simulateSweep`.

## License

Apache-2.0. Generated IDL and program metadata under `src/schemes/` stay under the `zkpaycc/contracts` BUSL-1.1 license (`D-148`).
