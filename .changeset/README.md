# Changesets

Run `pnpm changeset` to record a version bump for one or more workspace packages.
Releases are published exclusively by `.github/workflows/publish.yml` from signed git tags via npm OIDC Trusted Publishing (`--provenance`).

## Versioning policy

- All four packages (`@zkpay/core`, `@zkpay/registry`, `@zkpay/sdk`, `zkpay-recover`) are synchronized at `2.4.0`.
- **Single-package update:** increment only that package's patch version (e.g. `2.4.0` -> `2.4.1`, `2.4.2`, ...).
- **All-package update:** increment the minor version across all four packages together (e.g. `2.4.x` -> `2.5.0`, `2.6.0`, ...).
