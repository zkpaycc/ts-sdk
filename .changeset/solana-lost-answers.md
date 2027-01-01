---
'@zkpay/sdk': minor
---

When a node fails to answer `sendSolanaPayment`, the SDK looks the transaction up instead of passing the error on. It returns the signature of a payment that arrived, throws `PaymentFailedError` for one that failed, and otherwise `PaymentUnconfirmedError` with the `txHash` to look up and the `lastValidBlockHeight` after which it can't arrive any more. A payment that went through could look like an error before, and paying again paid twice. A payment that the network would not take any more is now a `PaymentRefusedError`, and nothing is sent. Its `reason` is `expired` when the payer took too long to sign. Sending the same plan again with the same `lifetime` returns the signature of the payment that arrived, also after the blockhash expired. When you pass `signAndSend`, your app sends the payment and has to do all this itself.

The constructor of `PaymentUnconfirmedError` takes one object, `{ batchId, txHash, lastValidBlockHeight, cause }`.

`detectEvmAtomicCapability` finds what a wallet lists for all chains under `0x0`, as EIP-5792 asks for.
