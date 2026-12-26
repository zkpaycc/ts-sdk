# `@zkpay/core`

Reads and writes zkpay payment ids, and defines what a chain adapter has to do. It has no chain library and makes no network call, so it runs in Node, browsers and Cloudflare Workers. Merchants use [`@zkpay/sdk`](../sdk/README.md), which has the adapters.

```ts
import { decodeId, digest, parse, paymentRef } from '@zkpay/core';

const { fields, terms, payload } = decodeId('zkpay1...');
paymentRef(digest(payload)); // '7W301-Z651K'

parse(pastedText); // a payment id, or everything else that the text can be
```

| Import | What for |
| --- | --- |
| `@zkpay/core` | `encodeId`, `decodeId` and `parse`, the digest, the payment ref and the marked group of an address, CAIP-2, CAIP-10 and CAIP-19 ids, the errors, and the types of a chain adapter |
| `@zkpay/core/bytes` | Small helpers for bytes, hex and minimal integers |
| `@zkpay/core/testing` | `defineAdapterConformanceSuite`, the tests that every adapter has to pass |
| `@zkpay/core/adapter-internal` | `issueVerifiedAnchor` and the checks that only an adapter needs |

`parse` names the payee of another wallet's payment link only when the link has exactly one. An unusual link is `unknown`.

## Errors

Every error of the `@zkpay/*` packages extends `ZkpayError` and has a `code` that stays the same for the same cause.

| Class | `code` | When |
| --- | --- | --- |
| `IdError` | `ID_*`, `PARSE_INPUT_TOO_LONG` | A text or a payload is no valid payment id. `rule` names the rule of the [spec](https://github.com/zkpaycc/spec/blob/main/id/SPEC.md) that it breaks |
| `AddressError` | `ADDRESS_SHAPE`, `ADDRESS_CHECKSUM`, `ADDRESS_ZERO` | An adapter refuses an address or a token |
| `UnsupportedFamilyError` | `UNSUPPORTED_FAMILY` | No adapter is there for the chain of the id |
| `UnsupportedSchemeError` | `UNSUPPORTED_SCHEME` | The adapter does not know this version of the zkpay contract |
| `UnsupportedAnchorError` | `UNSUPPORTED_ANCHOR` | The contract is not the zkpay one, or nobody verified it for this id |

## Refused destinations

`checkDestination` of an adapter answers `accepted`, `unchecked` when the chain could not be read, or `refused` with one of these codes. A new chain can add codes.

| Chain | `code` | The destination |
| --- | --- | --- |
| EVM | `destination_rejects_native` | is a contract that does not take the chain's own coin |
| Solana | `destination_executable` | is a program |
| Solana | `destination_token_account` | is a token account |
| Solana | `destination_program_owned` | belongs to a program |
| Sui | `destination_is_object` | is an object |

## Writing an adapter

An adapter implements `FamilyAdapter`. Run `defineAdapterConformanceSuite({ it }, fixture)` on it: among others, it checks that an adapter reports no deposit address for a contract that nobody verified, and no balance when the node is down.

Only `issueVerifiedAnchor` makes a `VerifiedAnchor`, and `deriveDeposit` refuses every other object. That stops a forgotten check, not an attacker.
