---
'@zkpay/sdk': patch
'zkpay-recover': patch
---

Export `SOLANA_MAX_SUPPORTED_TRANSACTION_VERSION` (`1`) from `@zkpay/sdk/solana`, pass it from `zkpay-recover` on Solana `getTransaction` reads, and retry when `getTransaction` returns `meta: null`.
