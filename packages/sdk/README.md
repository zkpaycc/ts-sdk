# `@zkpay/sdk`

Merchant SDK and chain adapters for zkpay v2 (`SDK-09`, `SDK-10`, `D-169`, `D-174`, `D-175`).

One package holds everything. Minting, reading deposits and verifying webhooks need no chain library:

```sh
pnpm add @zkpay/sdk
```

## Exports

- **`@zkpay/sdk`**: `createZkpay`, `NETWORKS`, `mintId`, `anchorFromRegistry`, `verifyWebhook`, `parseAmount`, `formatAmount`, `API_ERROR_CODES`, and all typed error classes (`ZkpayApiError`, `DestinationMismatchError`, `DestinationRefusedError`, `WebhookVerificationError`, `AmountError`, `SdkConfigError`, `ZkpayError`). Uses the EVM, Solana and Sui adapters below by itself.
- **`@zkpay/sdk/mint`**: transport-free local minting (`mintId`, `anchorFromRegistry`) for browsers, POS, and offline protocol mode with zero HTTP transport code.
- **`@zkpay/sdk/webhooks`**: standalone zero-`viem` EIP-712 webhook verification (`verifyWebhook`) using only `@noble/hashes`, `@noble/secp256k1`, `@zkpay/core`, and `@zkpay/registry`.
- **`@zkpay/sdk/testing`**: `signTestEvent` and `createWebhookFixtures` for your own webhook tests.

### Chain adapters

Merchants do not need these directly. Wallets, explorers, sweepers and recovery tools do. An adapter root loads no chain library; the subpaths in the last column do, so install that library next to the SDK to use them.

| Family | Root | Subpaths and the library they need |
| --- | --- | --- |
| `eip155/1` | `@zkpay/sdk/evm` | `@zkpay/sdk/evm/sweep` needs `viem` |
| `solana/1` | `@zkpay/sdk/solana` | `@zkpay/sdk/solana/sweep` needs `@solana/kit` |
| `sui/1` | `@zkpay/sdk/sui` | `@zkpay/sdk/sui/sweep` and `@zkpay/sdk/sui/grpc` need `@mysten/sui` |

- Each root exports its adapter (`eip155Adapter`, `solanaAdapter`, `suiAdapter`), `schemeConstants`, the address and deposit derivation helpers, and a `fetch` reader (`createEip155Reader`, `createSolanaRpcReader`, `createSuiGraphqlReader`).
- Each `./sweep` exports `buildSweep` and `simulateSweep`. A builder never signs. `evm/sweep` also has `buildDeployFactoryTx`, and `sui/sweep` has `buildImmutablePublishTx` and `buildCreateRegistryTx`.
- `buildSweep` on Solana takes `assetDetails[].tokenAccount` to sweep another token account of the deposit instead of its ATA.
- `createSuiGrpcReader` takes a `historyUrl`, a Sui GraphQL URL. Fullnodes prune old transactions, and `checkAnchor` needs the one that published the package. The reader checks the answer against the digest from the fullnode, so `historyUrl` does not have to be trusted.

Up to 2.0.1 these adapters were the packages `@zkpay/family-evm`, `@zkpay/family-solana` and `@zkpay/family-sui`. Replace `@zkpay/family-<name>` with `@zkpay/sdk/<name>` in imports; the exports are the same except for the `FAMILY_*_PACKAGE_NAME` constants, which are gone.

## Security model: decode and verify

> **zkpay issuance is a trust point unless you verify.** The SDK decodes every ID returned by the API and verifies its family, network, active anchor, pinned destination, and locally derived deposit address — throwing `DestinationMismatchError` on any discrepancy. If you call the HTTP API directly without `@zkpay/sdk`, decode each ID and check its destination yourself.

## Wallet separation & destinations

Your `destinations` are **public fund-receiving addresses** (for example, a cold wallet or Safe multisig). They can and should be completely different from the operational owner or staff wallet used to sign in to `app.zkpay.cc` (`D-175`). Never put a wallet private key in your server `.env` — API keys (`zk_live_...` / `zk_test_...`) are separate scoped tokens generated from the dashboard.

**Exchange deposit addresses as destinations (`D-154`)**: zkpay allows any valid address on account-based families, but on-chain sweeps do not attach exchange destination tags or memos. Do not use a shared exchange deposit address that requires a memo/tag, or funds may not be credited by the exchange.

## Optional `apiKey` and `orderSecret` behavior

Both `apiKey` and `orderSecret` are optional:

| Option | When set | When omitted |
| --- | --- | --- |
| `apiKey` | Sends `Authorization: Bearer <key>` to `https://api.zkpay.cc`. Strictly isolated by mode on the single server (`D-175`): `zk_live_...` accesses mainnet (`livemode: true`) only; `zk_test_...` accesses testnet (`livemode: false`) only (`403 key_mode_mismatch` on cross-mode writes). Payments appear under your merchant account and `listPayments()`. | All local/protocol-mode methods (`mintId`, `readDeposit`, `checkDestination`, `assertOwnId`, `verifyWebhook`) work with zero account. `createPayment` and `createOrder` register anonymously under strict per-IP rate limits (with optional per-payment `webhookUrl`) and never appear in any merchant account. `listPayments()` requires `apiKey`. |
| `orderSecret` (>= 32 bytes, never sent to zkpay) | With `orderId`, derives a deterministic 16-byte nonce via `HMAC-SHA256(orderSecret, orderId)[0..16]`. Retrying `mintId` / `createPayment` / `createOrder` with the same stored order inputs mints the exact byte-identical ID and deposit address. | Uses a fresh 16-byte CSPRNG random nonce on every call. Retrying mints a new ID at a new address, so persist and reuse the ID from the first call. |

## Quick start (with `orderSecret` vs random nonce)

```ts
import { NETWORKS, createZkpay } from '@zkpay/sdk';

const zkpay = createZkpay({
  apiKey: process.env.ZKPAY_API_KEY,           // optional: zk_live_... or zk_test_...
  orderSecret: process.env.ZKPAY_ORDER_SECRET, // optional: >= 32 bytes for deterministic retries
  destinations: {
    eip155: '0x1111111111111111111111111111111111111111',
    solana: 'GthHv5Dkk15SvJVU1uPhChJDwSEQKpqkqzkgNouJQC2m',
    sui: '0x000000000000000000000000000000000000000000000000000000000000000d',
  },
  rpcs: {
    [NETWORKS.BASE]: process.env.BASE_RPC_URL,
  },
});

// Deterministic retry flow (with orderSecret + orderId):
const { payment, checkoutUrl } = await zkpay.createPayment({
  network: NETWORKS.BASE,
  asset: 'USDC',
  amount: '25.00', // exact decimal string or atomic bigint (never JS number)
  orderId: 'ORD-4411',
});

// Random nonce flow (without orderSecret — persist minted.id before showing checkoutUrl):
const minted = await zkpay.mintId({
  network: NETWORKS.BASE,
  asset: 'USDC',
  amount: 25_000_000n,
});
```

## Permissionless custom tokens (protocol mode)

Hosted `api.zkpay.cc` and the zkpay sweeper officially support each launch network's **native coin plus USDC and USDT** (`D-140`). At the protocol layer (`mintId`, `readDeposit`, `/p/<id>`, `/x/<id>` Forward tool, and `zkpay-recover`), **any custom token** works permissionlessly (`D-174`):

```ts
const custom = await zkpay.mintId({
  network: NETWORKS.BASE,
  asset: { address: '0x4200000000000000000000000000000000000006', decimals: 18 },
  amount: '0.5', // or omit decimals and pass bigint atomic units (500_000_000_000_000_000n)
});

// Monitor via your own RPC (always includes the ID's own asset term even when unlisted):
const state = await zkpay.readDeposit(custom.id, { rpc: process.env.BASE_RPC_URL });
```

Merchants using custom tokens are responsible for monitoring and sweeping them (via `zkpay-recover`, the Explorer Forward tool, or the `sweep` subpath of the chain's adapter).

## Webhook verification & key rotation

```ts
import { verifyWebhook } from '@zkpay/sdk/webhooks';

// Pass the EXACT raw request body bytes or raw UTF-8 string (never JSON.stringify(req.body)):
const { event, webhookId } = await zkpay.verifyWebhook(rawBody, request.headers, {
  expectedPaymentId: async (paymentId) => (await orders.findByPaymentId(paymentId)) !== null,
  expected: { amount: 25_000_000n },
});
```

Pinned webhook signers ship inside `@zkpay/registry`'s hash-pinned snapshot (`webhook-signers.json`) and are never fetched at runtime.
- **Planned rotation**: a patch release of `@zkpay/registry` + `@zkpay/sdk` adds the new signer as `active` before the relay begins signing with both keys, then marks the old key `retiring`, and removes it in a subsequent release after the overlap window.
- **Emergency removal**: if an operator key leaks, an immediate patch release removes the compromised address with zero overlap. Upgrade `@zkpay/sdk` immediately; in the meantime, steps 5-6 (`expectedPaymentId` + `pinnedDestinations`) still prevent events for unknown IDs or foreign destinations from passing, and high-value orders should verify settlement on chain via `readDeposit` or their own RPC.

## License

Apache-2.0. Generated contract bytes under `src/{evm,solana,sui}/schemes/` stay under the `zkpaycc/contracts` BUSL-1.1 license (`D-148`).
