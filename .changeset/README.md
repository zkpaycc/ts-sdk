# Changesets

Run `pnpm changeset` to record a version bump for one or more workspace packages.
Releases are published exclusively by `.github/workflows/publish.yml` from signed git tags via npm OIDC Trusted Publishing (`--provenance`).
