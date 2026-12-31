# @zkpay/checkout

## 2.11.0

### Minor Changes

- The packages use a new zkpay contract on Sui testnet, `0xc5917c590dc622e957c1f83c6e888c81be8822aa5111312d7d460eb07f8e1788`. The fees stay in the contract, so the issuer of a coin can't stop a payment to a merchant by blocking the address that gets them.
  
  - This version refuses Sui payments that were made for the earlier test contract. `zkpay-recover@2.10.0` still sweeps them.
  - Older versions of `@zkpay/sdk` don't know the new contract, so on Sui testnet their `createPayment` fails. A fresh install of 2.2.0 to 2.10.0 also gets this version of `@zkpay/registry`, and then making a payment for Sui testnet ends in a `TypeError`. In 2.8.0 to 2.10.0 so does `listPayments` when a page has one. Update `@zkpay/sdk` if you use Sui testnet.
  - Every payment that goes straight to the contract now changes its shared `Registry`. When too many of them arrive at the same moment, Sui cancels some. That costs only gas and moves no money: pay again, or send the coins to the payment address, which has no such limit.

### Patch Changes

- Updated dependencies
  - @zkpay/core@2.11.0
  - @zkpay/registry@2.11.0
  - @zkpay/sdk@2.11.0

## 2.10.0

### Minor Changes

- Synchronized release with `@zkpay/sdk` and `zkpay-recover` for Sui party-object exclusion and receive-conflict recovery (`SWP-19`).

### Patch Changes

- Updated dependencies
  - @zkpay/sdk@2.10.0
  - @zkpay/core@2.10.0
  - @zkpay/registry@2.10.0

## 2.9.0

### Minor Changes

- The packages use the new zkpay contracts on the testnets:
  
  | Network | Contract |
  | --- | --- |
  | Sepolia, Base Sepolia, BNB testnet | `0xcE00271F04389E6A20b228Fb740EE9d5c7f45EB0` |
  | Solana devnet | `5aWmXKYqdefpqHNAjMrg4pSJVrMP85ikTDQvE4xE4PNq` |
  | Sui testnet | `0x4f25506780b22ca4b606a11bd32e787de3f49a99403f71af7f6c86e6400c0f51` |
  
  - This version refuses payments that were made for the earlier test contracts. `zkpay-recover@2.8.0` still sweeps them.
  - Older versions still use the earlier contracts, so on these networks their `createPayment` fails with `unsupported_anchor`, or with a `DestinationMismatchError` if you set an `apiKey`. Update if you use one of them.

### Patch Changes

- Updated dependencies
  - @zkpay/sdk@2.9.0
  - @zkpay/core@2.9.0
  - @zkpay/registry@2.9.0
