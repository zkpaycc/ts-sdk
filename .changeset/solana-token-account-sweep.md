---
"@zkpay/family-solana": major
"zkpay-recover": minor
---

Support sweeping any token account whose token owner is the deposit. `buildSweep` takes an optional `tokenAccount` per asset and `zkpay-recover sweep` takes `--token-account <addr>`; both still default to the associated token account, and balances still read only that account.

`zkpay-recover sweep` on Solana now reports an asset as swept only when the program logged a `Swept` record for it. Assets without one are listed as `unconfirmed`, with exit code 5 when nothing would be swept and 6 when a landed transaction does not confirm every asset.

Breaking in `@zkpay/family-solana`: the program hash changes, the `depositAta` input of `getSweepTokenInstruction` is now `depositTokenAccount`, and the `deposit-ata-frozen` defer reason is now `deposit-token-account-frozen`. In the generated client, `DeferReason.DepositAtaFrozen` is now `DeferReason.DepositTokenAccountFrozen`, and `ZKPAY_ERROR__WRONG_DEPOSIT_ATA` is now `ZKPAY_ERROR__WRONG_DEPOSIT_TOKEN_ACCOUNT`. `ZKPAY_PROGRAM_ADDRESS`, the default `programAddress` of the instruction builders and `findDepositPda`, is now the devnet program instead of the all-zero address, so pass the program of the payment ID as `buildSweep` does. `buildSweep` throws when `assets` or `assetDetails` lists one asset twice, and `simulateSweep` passes `commitment: 'confirmed'`.
