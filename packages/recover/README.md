# `zkpay-recover`

Makes the zkpay contract forward a payment to its merchant, without any zkpay server. The contract can only pay the merchant's address inside the payment id, less the 0.5% fee, so anyone can run it for anyone.

## Install

You can run it with `npx`, or install it:

```sh
npm install --global zkpay-recover
```

It needs Node.js 26 or newer.

## Forward a payment

You need the payment id, an RPC URL of the network that holds the money, and a wallet that pays the network fee.

```sh
npx zkpay-recover show <id>
npx zkpay-recover balances <id> --rpc <url>
npx zkpay-recover sweep <id> --rpc <url> --key prompt
```

`show` and `balances` only look. `sweep` shows the amounts and asks before it sends.

## Commands

| Command | What it does |
| --- | --- |
| `show <id>` | Shows everything the id holds. Works offline, also for a network or contract that this version does not know. |
| `address <id> [--rpc <url>]` | Proves that the contract runs the code of zkpay and shows the payment address. Only EVM payments work without `--rpc`. |
| `balances <id> --rpc <url> [--asset <asset>]...` | Shows what the payment address holds. |
| `sweep <id> --rpc <url> --key <source> [--asset <asset>]... [--yes]` | Forwards the money to the merchant. Tries every transaction in a dry run, shows the amounts and asks before it sends. |
| `sweep <id> --rpc <url> --print-unsigned [--sender <address>]` | Prints the transactions for another wallet to sign, and sends nothing. |
| `deploy-anchors <id> --rpc <url> --key <source>` | Deploys the zkpay contracts on an EVM network that does not have them yet. |

Every command takes `--json` and then prints one JSON document. `zkpay-recover --help` lists the other options.

`--asset` takes a symbol such as `USDC`, a token address or a CAIP-19 id. Without it, the tool looks at the native coin, the asset of the id and every asset that zkpay lists on the network. It cannot know about any other token that somebody sent, so name that one.

Before anything else, the tool compares the network that the RPC serves with the one it expects. It signs nothing when they differ.

## Keys

A key on the command line would stay in the shell history and in the process list, so `--key` only says where the key is:

- `file:<path>`
- `env:<VAR>`
- `prompt`, which asks at the terminal and shows nothing of what you type

| Network | Key |
| --- | --- |
| EVM | 64 hex digits, with or without `0x` |
| Solana | the JSON list of 64 numbers that `solana-keygen` writes |
| Sui | the `suiprivkey1...` text that `sui keytool export` prints |

For a hardware wallet, use `--print-unsigned`. Solana and Sui transactions name the wallet that pays, so they need `--sender`. A printed Solana transaction stays valid for about a minute.

## What a sweep reports

A transaction can succeed and still move nothing, for example because the merchant's address refuses the money. So `sweep` counts an asset as swept only when the zkpay contract recorded that in the transaction, and takes the amounts from that record. The JSON is the same on every network:

```json
{
  "family": "eip155",
  "network": "eip155:84532",
  "depositAddress": "0x...",
  "destination": "0x...",
  "assets": [
    { "asset": "eip155:84532/erc20:0x...", "decimals": 6, "amount": "25000000", "merchant": "24875000", "fee": "125000" }
  ],
  "unconfirmed": [
    { "asset": "eip155:84532/slip44:60", "reason": "payout-deferred" }
  ],
  "txHashes": ["0x..."]
}
```

Amounts are in the smallest unit of the asset. `unconfirmed` names each asset that was not forwarded, and why:

| `reason` | Meaning |
| --- | --- |
| `payout-deferred` | The merchant's address or the token refuses the transfer. The money stays at the payment address. |
| `destination-below-rent` | Solana: the merchant's account would hold less than the rent minimum. |
| `destination-frozen`, `deposit-token-account-frozen` | Solana: the issuer of the token froze that account. |
| `no-record`, `records-truncated` | The transaction landed without a readable record. Check the balance. |
| `balance-unreadable` | The RPC did not answer with a balance. `detail` says why. |
| `dry-run-failed` | The dry run failed, so nothing was sent for this asset. `detail` says why. |
| `transaction-refused`, `transaction-failed` | The transaction did not go through. |
| `transaction-unknown` | It was sent, but no block has it yet. Look it up before you try again. |
| `not-sent` | The sweep stopped at an earlier transaction. |

The tool prints the hash of every transaction before it sends it. It sends the same signed transaction again when an RPC does not answer, so a lost answer cannot pay twice or hide a payment.

Anyone can forward a payment, also while the tool runs. When that breaks one of its transactions or leaves one nothing to do, the tool sends the others, reads what is left and forwards that, up to three times. On Sui it then splits the coin objects over several transactions, the largest alone and first, so that somebody who keeps sweeping small ones cannot hold up the payment. What still stays after that is in `unconfirmed`.

Solana takes one transaction for each asset. Sui takes one for each asset and for every 500 coin objects, the largest first. It takes coin objects of a single unit only when there are no larger ones, and the contract hands back one that is alone. With `--print-unsigned` on Sui you get one transaction at a time, because each names the coin that pays its fee. `remaining` says how often to run the command again. Run it again too when somebody else swept a coin that your transaction names.

## Money on another EVM network

A payment has the same address on every EVM network. When somebody sent the money on the wrong one, name that network:

```sh
zkpay-recover sweep <id> --network eip155:137 --rpc <url> --key <source>
```

`--network` takes a name such as `base` or a CAIP-2 id. The money goes to the merchant's address on that network. Make sure that the merchant controls it there too, which is not a given for a smart contract wallet. When the network does not have the zkpay contracts yet, run `deploy-anchors` with the same options first.

## Solana token accounts

Tokens can sit in another account than the usual one, the associated token account. Name such an account:

```sh
zkpay-recover sweep <id> --rpc <url> --key <source> --token-account <address>
```

The account has to belong to the payment address and hold the token of the id. Pass `--asset <mint>` for another token. Only this account is swept.

`balances` also lists the last 10 transactions of the payment address, which show tokens that are not in the list.

## Sui endpoints

Pass a gRPC full node as `--rpc`, for example `https://fullnode.mainnet.sui.io:443`. A GraphQL URL works for `address` and `balances`, but not for `sweep`.

The tool reads the transaction that published the contract, because only that proves that nobody can change it. Full nodes drop old transactions after some time. The tool then asks a GraphQL endpoint that keeps them: the one that `--history-rpc` names, or else the public one of the network. It compares what it gets with the digest from your full node, so that endpoint cannot fake it. It sees your IP address and the transaction you ask for, but not the payment.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Done |
| `1` | The arguments are wrong |
| `2` | The id is invalid |
| `3` | The contract is unsupported or not on this network, or the RPC serves another network |
| `4` | Nothing to sweep |
| `5` | The dry run shows that nothing would be swept, so nothing was sent |
| `6` | A transaction was refused, failed, has no known outcome or did not forward every asset. With `--print-unsigned`: an asset stays that no transaction can move. Transactions that come later (`remaining`) don't count as that |
| `7` | The chain could not be read, so nothing was sent |

## Docs

- [Recovery without zkpay](https://docs.zkpay.cc/recovery)
- [Recovery by hand](https://github.com/zkpaycc/spec/blob/main/recovery/README.md), with `cast` and `sui` instead of this tool

## License

Apache-2.0.
