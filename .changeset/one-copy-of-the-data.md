---
'@zkpay/registry': minor
---

The lookups and `snapshot.json` now read the same copy of the data, and `zkpay-registry verify` checks that copy.

- `getSnapshot()` and everything in it is frozen, so no other code in your process can change a contract address.
- `zkpay-registry verify` has no `--snapshot` option. It checks the installed package, with `--expect <file>` against the hash you committed.
- `getAsset` finds an ERC-20 token in any letter case, and a Sui coin type with `::` or percent-encoded.
- Fields that can hold a placeholder of a network that is not live yet say so in their type: `` `TBD-${string}` ``.
- `REGISTRY_PACKAGE_NAME`, `PUBLIC_RPCS`, `PUBLIC_RPCS_UPDATED_AT` and the type `PublicRpcs` are gone. Use `getPublicRpcs(caip2)`.
