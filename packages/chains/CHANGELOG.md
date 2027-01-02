# @zkpay/chains

## 2.14.1

### Patch Changes

- Deduplicate `requirePackageId` inside `@zkpay/chains/sui` by sharing the helper from `./anchor.js` across `pay.ts` and `sweep.ts`.
