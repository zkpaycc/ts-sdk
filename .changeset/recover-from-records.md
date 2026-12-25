---
'zkpay-recover': minor
---

`sweep` counts an asset as paid only when the zkpay contract recorded the payout, on every network. A transaction can succeed and still pay nothing, for example when the merchant's address refuses the coin.

- The JSON of `sweep` is the same on every network: `assets` holds what was paid, `unconfirmed` holds each other asset with its `reason`, and `txHashes` lists every transaction. `txHash` is gone.
- The tool compares the network of the RPC with the expected one before anything else, and signs nothing when they differ.
- It prints the hash of a transaction before it sends it, and sends the same signed transaction again when the RPC does not answer.
- An unreadable balance is reported as unreadable, not as 0.
- The exit codes 5 (the dry run shows that nothing would be paid) and 6 (a transaction did not pay out every asset) now mean the same on every network. 3 is also for an RPC of another network, and 7 is new: the chain could not be read, so nothing was sent.
- `--print-unsigned` prints one object per transaction in `unsigned`. On Solana and Sui it needs `--sender`.
- `--asset` takes no `token-2022:` prefix, because the tool asks the chain for the program of a mint.
- On EVM networks the dry run gets no more gas than a transaction can have, and the gas limit covers the payout even when the RPC's estimate does not.
- An option that a command does not use is an error.
- On Sui, a deposit with more than 500 coin objects takes several transactions, and the tool sends them one after another.
- The package has only the command and nothing to import.
