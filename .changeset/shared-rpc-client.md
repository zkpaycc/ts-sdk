---
"@zkpay/sdk": patch
---

The EVM, Solana and Sui readers share one HTTP client. RPC errors now read the same on every chain: `HTTP 401 from <origin>`, `JSON-RPC error <code> from <origin>: <message>` and `No answer from <origin>: <reason>`.
