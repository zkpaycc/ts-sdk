export const USAGE = `zkpay-recover moves the money of a zkpay payment to its merchant, without any zkpay server.

Commands:
  zkpay-recover show <id>
  zkpay-recover address <id> [--rpc <url>]
  zkpay-recover balances <id> --rpc <url> [--asset <asset>]...
  zkpay-recover deploy-anchors <id> --rpc <url> --key <source>
  zkpay-recover sweep <id> --rpc <url> --key <source> [--asset <asset>]... [--yes]
  zkpay-recover sweep <id> --rpc <url> --print-unsigned [--sender <address>] [--asset <asset>]...

Options:
  --rpc <url>              RPC of the network that holds the money. On Sui, a gRPC full node.
  --key <source>           Where the key of the wallet that pays the network fee is:
                           file:<path>, env:<VAR> or prompt. Never the key itself.
  --asset <asset>          A symbol such as USDC, a token address or a CAIP-19 id. Without it, the
                           command looks at every asset that zkpay lists and at the asset of the id.
  --yes, -y                Sends without asking first.
  --print-unsigned         Prints the transactions for another wallet to sign, and sends nothing.
  --sender <address>       With --print-unsigned, the wallet that will sign. Required on Solana and Sui.
  --network <network>      EVM only: the money is on this network and not on the one of the payment,
                           such as base or eip155:137.
  --token-account <addr>   Solana only, for sweep: sweeps this token account of the payment address
                           instead of its associated token accounts.
  --history-rpc <url>      Sui only: the GraphQL URL to ask for the transaction that published the
                           contract when the --rpc full node no longer has it. Defaults to the public one.
  --json                   Prints one JSON document.
  --help, -h               Prints this text.

Exit codes:
  0  done
  1  the arguments are wrong
  2  the id is invalid
  3  the contract is unsupported or not on this network, or the RPC serves another network
  4  nothing to sweep
  5  the dry run shows that nothing would be swept, so nothing was sent
  6  a transaction was refused, failed, has no known outcome or did not forward every asset
  7  the chain could not be read, so nothing was sent`;
