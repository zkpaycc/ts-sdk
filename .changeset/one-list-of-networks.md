---
'@zkpay/registry': minor
'@zkpay/sdk': minor
---

- `isOpen`, `isServed` and `isDeployed` from `@zkpay/registry` say what the `status` of a contract means: it takes new payments, zkpay forwards its payments, it exists. `listNetworks({ deployment: isOpen })` lists the networks that take new payments.
- `@zkpay/sdk/evm` exports `EIP7708_SYSTEM_ADDRESS`, the address in whose name networks with EIP-7708 log each transfer of the coin.
