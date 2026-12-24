# @zkpay/registry

## 2.0.1

### Patch Changes

- 4580011: Update the bundled registry snapshot with the new Solana devnet and Sui testnet deployments. `solana/1` on devnet is now program `4ArHunTVsxCx2EQuw4nZXJrefKqyB78kASWTiLikNT41`, and `sui/1` on Sui testnet is now Registry `0xde1a7eacbcca75e0f76839f32c2294a7a6cce094fd28332002e99ade26677085`.
  
  Payment IDs that name the earlier Solana devnet program or Sui testnet Registry no longer verify: `checkAnchor` returns `unsupported` with `code-mismatch`. Create new payment IDs for these two testnets. To verify the new ones, use this snapshot with version 2.0.1 of `@zkpay/sdk`, or of `@zkpay/family-solana` and `@zkpay/family-sui`; version 2.0.0 returns `code-mismatch` for them. The EVM deployments did not change.
  
  The public RPC list replaces two endpoints that stopped answering: `https://eth.drpc.org` for Ethereum and `https://sepolia.drpc.org` for Ethereum Sepolia.
