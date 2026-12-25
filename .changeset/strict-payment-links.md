---
'@zkpay/core': minor
---

`parse` names the payee of another wallet's payment link only when the link has exactly one, and with its `network` when the link says it. An unusual `ethereum:`, `sui:`, `ton:` or `near:` link is `unknown`. Payment ids are read and written as before.

- An adapter also needs `tokenStandards`, `encodeToken` and `deploymentConstants`. `createReader` takes `{ network, finality }`.
- `defineAdapterConformanceSuite` needs `deployment`, `unknownDeployment`, `tokens`, `assets` and `invalidAnchorId` in its fixture. It checks that an adapter reports no balance and no accepted destination when the node is down. `runAdapterConformanceChecks` is gone.
- New types for what a sweep paid: `SweepOutcome`, `UnconfirmedAsset` and `UnconfirmedReason`. `UnsignedSweep.summary` has the `deposit` address. `SweepOptions` only has `sender`.
- `AssetRef.decimals` can be `undefined`, when nobody knows them.
- New entry `@zkpay/core/bytes` with the helpers for bytes and hex.
- `toCaip19` returns `undefined` for bytes that name no asset.
- Constants that no other package needs are no longer exported, among them `FAMILIES`, `FORMAT_VERSION_V2`, `NONCE_BYTES` and `ID_HRP`.
