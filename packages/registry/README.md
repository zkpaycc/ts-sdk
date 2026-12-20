# `@zkpay/registry`

Hash-pinned canonical RFC 8785 (JCS) network, asset, scheme-deployment, and webhook-signer registry snapshot built from `zkpaycc/spec`, plus the separate non-hashed `@zkpay/registry/public-rpcs` fallback RPC list (`D-97`, `D-155`, `D-170`, `ARCH-04`).

Zero runtime dependencies. Works identically in browsers, edge runtimes, and Node `>=26`.

## Exports

- **`@zkpay/registry`**: `SNAPSHOT_SHA256`, `SPEC_REF`, `NETWORKS`, `SUI_NETWORK_REF_MAP`, `getSnapshot`, `getNetwork`, `getNetworkByRef`, `getAsset`, `getSchemeDeployment`, `listNetworks`, `listWebhookSigners`, `createRegistryClient`, and generated schema types (`Snapshot`, `Network`, `Asset`, `SchemeDeployment`, `WebhookSigner`).
- **`@zkpay/registry/public-rpcs`**: `PUBLIC_RPCS`, `PUBLIC_RPCS_UPDATED_AT`, `getPublicRpcs` — keyless public fallback RPC hints explicitly excluded from `SNAPSHOT_SHA256`.
- **`@zkpay/registry/snapshot.json`**: raw RFC 8785 (JCS) canonical JSON bytes (no trailing newline) for byte-verbatim serving (e.g. `GET /v2/registry`).

## Pinning in a consumer

Applications (`web`, `app`, merchant services) pin both the exact package version and the expected canonical snapshot SHA-256 so CI fails if the installed snapshot bytes ever drift:

1. Pin an exact `@zkpay/registry` version (no `^` or `~`) in your consumer `package.json`:

   ```json
   {
     "dependencies": {
       "@zkpay/registry": "1.0.0-next.0"
     }
   }
   ```

2. Commit a `registry.sha256` file beside `package.json` containing the 64-character lowercase hex `SNAPSHOT_SHA256` for that release.

3. Add a CI verification step right after `pnpm install --frozen-lockfile`:

   ```bash
   pnpm exec zkpay-registry verify --expect registry.sha256
   ```

The command hashes `node_modules/@zkpay/registry/snapshot.json`, fails unless it equals both the package's `SNAPSHOT_SHA256` and `registry.sha256`, and prints `@zkpay/registry@<version> spec=<tag>@<commit> sha256=<hash>` on one line for your CI audit log.
