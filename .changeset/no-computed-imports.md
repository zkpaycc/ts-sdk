---
"@zkpay/sdk": minor
---

Remove `@zkpay/sdk/pay`. It failed in apps whose bundler includes the SDK, such as a Vite or esbuild build for the browser, because it loaded the code of each network by a computed name. Import `@zkpay/sdk/evm/pay`, `@zkpay/sdk/solana/pay` or `@zkpay/sdk/sui/pay` instead.
