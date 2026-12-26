# Test vectors from `zkpaycc/spec`

Copies from [`zkpaycc/spec`](https://github.com/zkpaycc/spec), so that the tests run without a second checkout. `PIN` names the commit they come from.

| Folder | From | Read by |
| --- | --- | --- |
| `format`, `deposit`, `webhooks` | `vectors/` | The tests, through `tools/spec-vectors.ts`. A file that is missing, changed or not listed in the `SHA256SUMS` of its folder fails them |
| `registry-schema` | `registry/schema/` | `pnpm gen:registry-types`, which writes the types of `@zkpay/registry` |

To update, copy the changed files, write the `SHA256SUMS` of their folder again (`find * -name '*.json' | sort | xargs shasum -a 256 > SHA256SUMS`) and set `PIN` to the merged commit.
