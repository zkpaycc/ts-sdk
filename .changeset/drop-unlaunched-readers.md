---
"@zkpay/core": patch
---

Remove the `TronReader`, `TvmReader`, `NearReader` and `NearAccountView` types and the `stateInit` deposit extra. No published adapter used them. Payment IDs for those chains still encode and decode as before.
