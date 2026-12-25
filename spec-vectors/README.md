# Test vectors from `zkpaycc/spec`

Copies of the test vectors in [`zkpaycc/spec`](https://github.com/zkpaycc/spec), so the tests run without a second checkout. `PIN` names the spec commit they come from. `SHA256SUMS` in each folder covers its files, and the tests check it before they read them.

To update: copy the changed files from `vectors/` in the spec, refresh that folder's `SHA256SUMS`, and set `PIN` to the merged spec commit. If a `spec/` checkout exists in the root of this repo, `tools/run-spec-vectors.ts` uses it instead.

`registry-schema/` comes from `registry/schema/` in the spec. `pnpm gen:registry-types` builds the types of `@zkpay/registry` from it.
