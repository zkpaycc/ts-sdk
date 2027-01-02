# `@zkpay/registry`

Lists the networks, assets, contracts and webhook signers that zkpay knows. It is one frozen snapshot of the data in [`zkpaycc/spec`](https://github.com/zkpaycc/spec), has no dependencies and makes no network call.

To take payments, use [`@zkpay/sdk`](https://github.com/zkpaycc/ts-sdk/tree/main/packages/sdk), which reads this package for you.

## Install

```sh
npm install @zkpay/registry
```

It needs Node.js 26 or newer.

## Look something up

```ts
import { getAsset, getSchemeDeployment, isOpen, listNetworks } from '@zkpay/registry';

listNetworks({ deployment: isOpen }); // the networks that take new payments
getAsset('eip155:84532/erc20:0x036CbD53842c5426634e7929541eC2318f3dCF7e')?.decimals; // 6
getSchemeDeployment('eip155:84532', 'eip155/1')?.anchor; // the contract address
```

## Exports

| Export | What it is |
| --- | --- |
| `getNetwork`, `getNetworkByRef`, `getAsset`, `getSchemeDeployment` | One entry, or `undefined` when there is none |
| `listNetworks`, `listWebhookSigners` | All entries, or those that match a filter |
| `isOpen`, `isServed`, `isDeployed` | What the status of a contract means: it takes new payments, its payments are still forwarded automatically, it exists |
| `getSnapshot` | All data at once, frozen |
| `bundledRegistry` | All of these lookups as one object, for code that takes a registry client |
| `createRegistryClient(snapshot)` | The same lookups over other data, such as a snapshot with your local chain |
| `NETWORKS`, `NETWORK_REF_MAP` | CAIP-2 ids as constants, and by lookup-mapped chain identifier |
| `SNAPSHOT_SHA256`, `SPEC_REF` | The hash of the data, and the spec release it comes from |
| `@zkpay/registry/public-rpcs` | `getPublicRpcs(caip2)`: public nodes that need no key |
| `@zkpay/registry/snapshot.json` | The data as canonical JSON ([RFC 8785](https://www.rfc-editor.org/rfc/rfc8785)) |

A deployment with the status `planned` has no contract yet. Its `anchor`, `deployTx`, `deployBlock` and `treasury` can be placeholders that start with `TBD-`. On Sui there is no `treasury`, because the fees stay in the contract. The hash doesn't cover the public nodes, so that a dead one can be replaced.

## Pin the data

Contract addresses come from this package, so an application can check in CI that it has the data it expects:

1. Pin the exact version of `@zkpay/registry`, without `^`.
2. Commit a file `registry.sha256` with the `SNAPSHOT_SHA256` of that version.
3. After the install, run `pnpm exec zkpay-registry verify --expect registry.sha256`.

It prints the installed version, spec release and hash. It fails unless the data that the lookups read, `snapshot.json` and `SNAPSHOT_SHA256` all match the file.

## Docs

- [Amounts and networks](https://docs.zkpay.cc/amounts)
- [The data and its rules](https://github.com/zkpaycc/spec/tree/main/registry)

## License

Apache-2.0.
