# `@zkpay/core`

Pure-TypeScript zkpay v2 payment ID codec (`format 0x02`), bech32m text layer, `parse(input)` input classifier, digest / payment-ref / marked-group / nonce helpers, CAIP-2 / CAIP-10 / CAIP-19 mapping, core error classes, and the `FamilyAdapter` interface.

Zero chain SDK dependencies and zero network calls.

## Error Classes and Stable Codes

Every programmatic error thrown by `@zkpay/*` extends `ZkpayError` with a stable string `code`:

| Class | `code` values | Meaning |
| --- | --- | --- |
| `IdError` | `ID_TOO_LONG`, `ID_FORMAT`, `ID_FAMILY`, `ID_SCHEME`, `ID_LENGTH`, `ID_TRUNCATED`, `ID_FIELD_EMPTY`, `ID_NETWORK`, `ID_ANCHOR`, `ID_DESTINATION`, `ID_TERM_ORDER`, `ID_TERM_VALUE`, `ID_NONCANONICAL`, `ID_TEXT_LENGTH`, `ID_TEXT_CASE`, `ID_TEXT_HRP`, `ID_TEXT_CHARSET`, `ID_TEXT_CHECKSUM`, `ID_TEXT_BECH32`, `ID_TEXT_PADDING`, `PARSE_INPUT_TOO_LONG` | Payment ID encoding, decoding, or `parse(input)` violation (`rule` holds the `P*`, `F-*`, or `T*` rule ID when applicable) |
| `UnsupportedFamilyError` | `UNSUPPORTED_FAMILY` | No adapter in `AdapterSet` handles the ID's family |
| `UnsupportedSchemeError` | `UNSUPPORTED_SCHEME` | Registered family adapter does not support the ID's contract scheme byte |
| `UnsupportedAnchorError` | `UNSUPPORTED_ANCHOR` | Anchor failed verification, was hand-built without `issueVerifiedAnchor`, or does not match the ID passed to `deriveDeposit` |
| `AddressError` | `ADDRESS_SHAPE`, `ADDRESS_CHECKSUM`, `ADDRESS_ZERO` | Address string rejected by `FamilyAdapter.parseAddress` |

## Destination Refusal Codes (`D-111`, `API-04`, `SDK-02`)

`FamilyAdapter.checkDestination` returns `{ status: 'refused', code }` using the canonical strings exported in `DESTINATION_REFUSAL_CODES` so the create tool, the backend API (`POST /v2/destinations/validate` and `POST /v2/payments`), and `@zkpay/sdk` report the exact same code:

| Family | Refusal `code` | Meaning |
| --- | --- | --- |
| `eip155` | `destination_rejects_native` | Simulated 1-wei native call reverted (contract has no payable receive/fallback) |
| `solana` | `destination_executable` | Destination account is executable (a program) |
| `solana` | `destination_token_account` | Destination account is an SPL Token / Token-2022 account |
| `solana` | `destination_program_owned` | Destination account is owned by a program other than the System program |
| `sui` | `destination_is_object` | Destination ID is an existing on-chain object ID |
| `tron`, `tvm`, `near` | *(returns `unchecked: 'no-check-for-family'`)* | No native-coin refusal rule defined yet |

`DestinationCheck.code` is an open `string` so future families can add refusal codes without editing `@zkpay/core`.

## `VerifiedAnchor` Branding Note

`VerifiedAnchor` uses a module-private TypeScript `unique symbol` brand and a module-private runtime `WeakSet` populated exclusively by `issueVerifiedAnchor` on the `@zkpay/core/adapter-internal` subpath. ESLint restricts `@zkpay/core/adapter-internal` imports to `@zkpay/family-*` packages and `@zkpay/sdk/src/mint.ts`.

This branding stops accidental omission of anchor verification and prevents passing hand-built plain objects to `deriveDeposit`. **It is an ergonomics and correctness guardrail, not a cryptographic security boundary.**
