# @zkpay/checkout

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
