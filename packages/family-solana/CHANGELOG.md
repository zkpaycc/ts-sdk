# @zkpay/family-solana

## 2.0.1

### Patch Changes

- 4580011: Reader errors name only the origin of the RPC URL, without its path and query. The EVM, Solana and Sui readers check every URL when they are created and throw a `RangeError` for one that `fetch` cannot request: one that is not `http://` or `https://`, or that has a username or password. A relative URL still works where there is a page to resolve it against.
  
  Upgrade the `@zkpay` packages together. A family package refuses a `VerifiedAnchor` made by another installed copy of `@zkpay/core`.
- 4580011: Update the bundled registry snapshot with the new Solana devnet and Sui testnet deployments. `solana/1` on devnet is now program `4ArHunTVsxCx2EQuw4nZXJrefKqyB78kASWTiLikNT41`, and `sui/1` on Sui testnet is now Registry `0xde1a7eacbcca75e0f76839f32c2294a7a6cce094fd28332002e99ade26677085`.
  
  Payment IDs that name the earlier Solana devnet program or Sui testnet Registry no longer verify: `checkAnchor` returns `unsupported` with `code-mismatch`. Create new payment IDs for these two testnets. To verify the new ones, use this snapshot with version 2.0.1 of `@zkpay/sdk`, or of `@zkpay/family-solana` and `@zkpay/family-sui`; version 2.0.0 returns `code-mismatch` for them. The EVM deployments did not change.
- 4580011: Support sweeping any token account whose token owner is the deposit. `buildSweep` takes an optional `tokenAccount` per asset and `zkpay-recover sweep` takes `--token-account <addr>`; both still default to the associated token account, and balances still read only that account.
  
  `zkpay-recover sweep` on Solana now reports an asset as swept only when the program logged a `Swept` record for it. Assets without one are listed as `unconfirmed`, with exit code 5 when nothing would be swept and 6 when a landed transaction does not confirm every asset.
  
  Breaking in `@zkpay/family-solana`: the program hash changes, the `depositAta` input of `getSweepTokenInstruction` is now `depositTokenAccount`, and the `deposit-ata-frozen` defer reason is now `deposit-token-account-frozen`. In the generated client, `DeferReason.DepositAtaFrozen` is now `DeferReason.DepositTokenAccountFrozen`, and `ZKPAY_ERROR__WRONG_DEPOSIT_ATA` is now `ZKPAY_ERROR__WRONG_DEPOSIT_TOKEN_ACCOUNT`. `ZKPAY_PROGRAM_ADDRESS`, the default `programAddress` of the instruction builders and `findDepositPda`, is now the devnet program instead of the all-zero address, so pass the program of the payment ID as `buildSweep` does. `buildSweep` throws when `assets` or `assetDetails` lists one asset twice, and `simulateSweep` passes `commitment: 'confirmed'`.
- Updated dependencies [4580011]
- Updated dependencies [4580011]
  - @zkpay/core@2.0.1
