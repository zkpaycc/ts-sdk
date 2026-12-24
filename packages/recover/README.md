# `zkpay-recover`

Permissionless recovery CLI for zkpay v2 payment IDs (`eip155/1`, `solana/1`, `sui/1`).
Requires **no zkpay server** — give it a payment ID, your own RPC URL, and a funded gas key to verify the anchor, inspect balances, deploy anchors (`eip155`), and sweep funds directly to the destination encoded in the ID.

## Commands

```bash
zkpay-recover show <id> [--json]
zkpay-recover address <id> [--rpc <url>] [--json]
zkpay-recover balances <id> --rpc <url> [--asset <caip19|symbol>]... [--json]
zkpay-recover deploy-anchors <id> --rpc <url> --key <source> [--json]
zkpay-recover sweep <id> --rpc <url> [--key <source>] [--sender <addr>] [--asset <caip19|symbol>]... [--yes] [--print-unsigned] [--json]
```

`--rpc` takes an `http://` or `https://` URL without a username or password, and so does `--history-rpc`.

## Sui endpoints

Pass a gRPC fullnode as `--rpc`, for example `https://fullnode.mainnet.sui.io:443`. It serves every command. A Sui GraphQL URL works for `address` and `balances`, but `sweep` needs gRPC.

The anchor check reads the transaction that published the package, because it is the only proof that nobody can upgrade that package. Fullnodes prune old transactions, public ones after about two weeks. When your fullnode cannot return it, for example because it pruned it, the CLI asks a Sui GraphQL endpoint that keeps history:

- `--history-rpc <graphql-url>` picks the endpoint.
- Without it, the CLI uses the public GraphQL URL of the network, `https://graphql.mainnet.sui.io/graphql` or `https://graphql.testnet.sui.io/graphql`.

The CLI hashes the transaction it gets back and compares it with the digest from your `--rpc` fullnode, so the history endpoint cannot fake a result. It sees your IP address and which publish transaction you asked for, but not the payment ID. If neither endpoint returns the transaction, the anchor stays unverified, nothing is sent, and the error names what each endpoint answered.

## Key Sources & Formats

Private keys are **never** accepted in command-line arguments. Pass one of:

- `--key file:<path>`
- `--key env:<VAR>`
- `--key prompt` (hidden terminal input)

Per-family key formats:

- **`eip155`**: 32-byte hex private key (optional `0x` prefix).
- **`solana`**: `solana-keygen` JSON array of 64 integers (`[0..255]`).
- **`sui`**: Bech32 `suiprivkey1...` string as printed by `sui keytool export`.

For hardware wallets or offline signers, pass `--print-unsigned` (no `--key` required) to emit target + calldata (`eip155`) or unsigned base64 transactions (`solana` v0, `sui` PTB).

## Exit Codes

| Code | Meaning |
| --- | --- |
| `0` | Done |
| `1` | Usage / missing flag / invalid key source |
| `2` | Invalid payment ID |
| `3` | Anchor unsupported or not deployed |
| `4` | Nothing to sweep |
| `5` | Simulation failed |
| `6` | Transaction failed |
