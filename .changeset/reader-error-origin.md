---
'@zkpay/core': patch
'@zkpay/family-evm': major
'@zkpay/family-solana': major
'@zkpay/family-sui': major
'@zkpay/sdk': major
---

Reader errors name only the origin of the RPC URL, without its path and query. The EVM, Solana and Sui readers check every URL when they are created and throw a `RangeError` for one that `fetch` cannot request: one that is not `http://` or `https://`, or that has a username or password. A relative URL still works where there is a page to resolve it against.

`@zkpay/family-evm` moves to `@zkpay/core` 3. It refuses a `VerifiedAnchor` made by `@zkpay/core` 2, so upgrade both together, or upgrade `@zkpay/sdk`.
