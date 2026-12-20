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
