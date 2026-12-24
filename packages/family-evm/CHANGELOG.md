# @zkpay/family-evm

## 2.0.1

### Patch Changes

- 4580011: Reader errors name only the origin of the RPC URL, without its path and query. The EVM, Solana and Sui readers check every URL when they are created and throw a `RangeError` for one that `fetch` cannot request: one that is not `http://` or `https://`, or that has a username or password. A relative URL still works where there is a page to resolve it against.
  
  Upgrade the `@zkpay` packages together. A family package refuses a `VerifiedAnchor` made by another installed copy of `@zkpay/core`.
- Updated dependencies [4580011]
- Updated dependencies [4580011]
  - @zkpay/core@2.0.1
