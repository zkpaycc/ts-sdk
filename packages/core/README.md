# `@zkpay/core`

Reads and writes zkpay payment ids, and defines the interface of a chain adapter. It loads no chain library and makes no network call, so it runs in Node.js, browsers and Cloudflare Workers.

To take payments, use [`@zkpay/sdk`](https://github.com/zkpaycc/ts-sdk/tree/main/packages/sdk), which builds on this package.

## Install

```sh
npm install @zkpay/core
```

It needs Node.js 26 or newer.

## Read a payment id

```ts
import { decodeId, digest, paymentRef } from '@zkpay/core';

const { fields, terms, payload } = decodeId('zkpay1...');
paymentRef(digest(payload)); // '7W301-Z651K', the short code that people compare
```

`decodeId` throws an `IdError` when the id is damaged. It can't know whose payment it is, so compare the destination in `fields` with your own wallet.

To find out what a pasted text is, use `parse`. It recognizes payment ids, addresses, transactions and the payment links of other wallets:

```ts
import { parse } from '@zkpay/core';

const result = parse('zkpay1...');
```

It names the payee of another wallet's payment link only when the link has exactly one. An unusual link is `unknown`.

## Imports

| Import | What for |
| --- | --- |
| `@zkpay/core` | `encodeId`, `decodeId` and `parse`, the digest, the payment ref and the marked group of an address, CAIP-2, CAIP-10 and CAIP-19 ids, the errors, and the types of a chain adapter |
| `@zkpay/core/bytes` | Small helpers for bytes, hex and minimal integers |
| `@zkpay/core/testing` | `defineAdapterConformanceSuite`, the tests that every adapter has to pass |
| `@zkpay/core/adapter-internal` | `issueVerifiedAnchor` and the checks that only an adapter needs |

## Errors

Every error of the `@zkpay/*` packages extends `ZkpayError` and has a `code` that stays the same for the same cause.

| Class | `code` | When |
| --- | --- | --- |
| `IdError` | `ID_*`, `PARSE_INPUT_TOO_LONG` | A text or a payload is no valid payment id. `rule` names the rule of the [spec](https://github.com/zkpaycc/spec/blob/main/id/SPEC.md) that it breaks |
| `AddressError` | `ADDRESS_SHAPE`, `ADDRESS_CHECKSUM`, `ADDRESS_ZERO` | An adapter refuses an address or a token |
| `UnsupportedFamilyError` | `UNSUPPORTED_FAMILY` | No adapter is there for the chain of the id |
| `UnsupportedSchemeError` | `UNSUPPORTED_SCHEME` | The adapter doesn't know this version of the zkpay contract |
| `UnsupportedAnchorError` | `UNSUPPORTED_ANCHOR` | The contract is not one that this version knows, or nobody verified it for this id |

## Refused destinations

`checkDestination` of an adapter answers `accepted`, `unchecked` when the chain could not be read, or `refused` with one of these codes. A new chain can add codes.

| Chain | `code` | The destination |
| --- | --- | --- |
| EVM | `destination_rejects_native` | is a contract that doesn't take the chain's own coin |
| EVM | `destination_is_token` | is an ERC-20 or ERC-721 contract. Most of them never give back what is sent to them |
| Solana | `destination_executable` | is a program |
| Solana | `destination_token_account` | is a token account |
| Solana | `destination_program_owned` | belongs to a program |
| Sui | `destination_is_object` | is an object |

## Write an adapter

An adapter implements `FamilyAdapter`. Run `defineAdapterConformanceSuite({ it }, fixture)` on it. Among other things, that checks that the adapter gives no payment address for a contract that nobody verified, and no balance when the node is down.

Only `issueVerifiedAnchor` makes a `VerifiedAnchor`, and `deriveDeposit` refuses every other object. That stops a forgotten check, not an attacker.

## Docs

- [Checking payment ids](https://docs.zkpay.cc/verify-ids)
- [Words we use](https://docs.zkpay.cc/glossary)
- [The format of a payment id](https://github.com/zkpaycc/spec/blob/main/id/SPEC.md)

## License

Apache-2.0.
