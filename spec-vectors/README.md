# Pinned `zkpaycc/spec` Golden Vectors

While `zkpaycc/spec` is private before launch (`D-135`), golden vector files are vendored here and pinned by `PIN` + per-suite `SHA256SUMS` (matching the pattern used in `zkpaycc/contracts/spec-vectors/`).

When `ts-sdk/spec` is initialized as a git submodule (once `spec` is public or CI has a read-only GitHub App token), `tools/run-spec-vectors.ts` automatically prefers `spec/vectors/` over `spec-vectors/`.
