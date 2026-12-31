---
'@zkpay/sdk': minor
---

When a node fails to answer `sendSolanaPayment`, the SDK looks the transaction up instead of passing the error on. It returns the signature of a payment that arrived, throws `PaymentFailedError` for one that failed, and otherwise `PaymentUnconfirmedError` with the `signature` to look up. A payment that went through could look like an error before, and paying again paid twice.

`detectEvmAtomicCapability` finds what a wallet lists for all chains under `0x0`, as EIP-5792 asks for.
