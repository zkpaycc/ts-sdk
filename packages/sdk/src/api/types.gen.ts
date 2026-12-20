/*
 * AUTO-GENERATED FILE - DO NOT EDIT DIRECTLY.
 * Source: zkpaycc/app@e1386e9b7c77953a19ac791bc5b5cb168c3656be:apps/api/openapi.json
 * SHA-256: da64fdd803278c5643d72aea9c915d03099068e94da9ab68df11489d5392bb41
 * Generator: tools/gen-openapi-types.ts (openapi-typescript)
 */
export type paths = {
    readonly "/api/solana/tx/{digest}": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Solana Pay Transaction Request metadata (short 64-hex digest URL) */
        readonly get: operations["OrdersAndPublicController_getSolanaTxMeta"];
        readonly put?: never;
        /** Build Solana Pay Transaction Request response for registered Solana payment */
        readonly post: operations["OrdersAndPublicController_postSolanaTx"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/livez": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Liveness probe */
        readonly get: operations["HealthController_livez"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/o/{handle}": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** 302 redirect from short order handle to hosted /o#<id1>,<id2>,... */
        readonly get: operations["OrdersAndPublicController_redirectOrder"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/r/{digest}": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** 302 redirect from short digest link to hosted /p/<id> */
        readonly get: operations["OrdersAndPublicController_redirectPayment"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/readyz": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Readiness probe (Postgres + latest migration + Redis) */
        readonly get: operations["HealthController_readyz"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/api-keys": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** List API keys (never returns secrets) */
        readonly get: operations["MerchantsController_listApiKeys"];
        readonly put?: never;
        /** Create a scoped zk_live_ or zk_test_ API key (shown once) */
        readonly post: operations["MerchantsController_createApiKey"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/api-keys/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        readonly post?: never;
        /** Revoke an API key immediately (idempotent) */
        readonly delete: operations["MerchantsController_revokeApiKey"];
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/auth/actions": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Issue a fresh single-use challenge for an owner-signed sensitive action */
        readonly post: operations["AuthController_createActionChallenge"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/auth/nonce": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Issue a single-use CAIP-122 sign-in nonce (eip155, solana, sui) */
        readonly get: operations["AuthController_getNonce"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/auth/session": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Verify CAIP-122 signature and issue v2 Bearer JWT session */
        readonly post: operations["AuthController_createSession"];
        /** Log out and add session jti to Redis denylist */
        readonly delete: operations["AuthController_deleteSession"];
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/destinations": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** List pinned payout destinations for this merchant */
        readonly get: operations["MerchantsController_listDestinations"];
        readonly put?: never;
        /** Add or immediately replace a pinned payout destination (owner action signature required, D-171) */
        readonly post: operations["MerchantsController_setDestination"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/destinations/{id}/retire": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Retire a payout destination immediately and flag existing IDs with destination_retired_at */
        readonly post: operations["MerchantsController_retireDestination"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/destinations/changes": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** List append-only destination change audit history */
        readonly get: operations["MerchantsController_listDestinationChanges"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/destinations/validate": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Validate a payout destination and asset list per family (D-111) */
        readonly post: operations["OrdersAndPublicController_validateDest"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/events": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** List merchant events with delivery status (OwnerScope + D-175 isolated) */
        readonly get: operations["WebhooksController_listEvents"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/events/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Read one merchant event, exact rendered bodies, and all delivery attempts */
        readonly get: operations["WebhooksController_getEvent"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/events/{id}/resend": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Resend an event with a fresh 72h delivery window (owner session only) */
        readonly post: operations["WebhooksController_resendEvent"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/exports": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Export caller merchant payments in CSV or JSON (OwnerScope + D-175 isolated) */
        readonly get: operations["PaymentsController_exportPayments"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/forwards": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Owner-scoped Forwards (Payouts) reconciliation ledger (JSON or CSV) */
        readonly get: operations["PaymentsController_listForwards"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/incidents/address-mismatch": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Report checkout address cross-check mismatch metric (writes nothing to DB) */
        readonly post: operations["OrdersAndPublicController_reportAddressMismatch"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/merchant/settings": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Read merchant tolerance, fiat currency, and price-hold defaults */
        readonly get: operations["MerchantsController_getSettings"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /** Update merchant tolerance, fiat currency, or price-hold defaults */
        readonly patch: operations["MerchantsController_patchSettings"];
        readonly trace?: never;
    };
    readonly "/v2/merchants": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Create a merchant account for the signed-in operational owner wallet */
        readonly post: operations["MerchantsController_createMerchant"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/merchants/me": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Read current merchant profile and operational wallet role */
        readonly get: operations["MerchantsController_getMe"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /** Update optional alert email (owner action signature required) */
        readonly patch: operations["MerchantsController_patchMe"];
        readonly trace?: never;
    };
    readonly "/v2/merchants/me/onboarding": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Batch-pin initial payout destinations and optional starter test+live API keys in one signature */
        readonly post: operations["MerchantsController_completeOnboarding"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/merchants/me/wallets": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** List active operational wallets linked to this merchant */
        readonly get: operations["MerchantsController_listWallets"];
        readonly put?: never;
        /** Create a 24h single-use invite to link a staff operational wallet */
        readonly post: operations["MerchantsController_inviteWallet"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/merchants/me/wallets/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        readonly post?: never;
        /** Remove a staff wallet (action signature sent in headers) */
        readonly delete: operations["MerchantsController_removeWallet"];
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/minimums": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Effective sweep thresholds and guidance minimums per (network, asset) */
        readonly get: operations["HealthController_getMinimums"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/orders": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** List caller merchant orders */
        readonly get: operations["OrdersAndPublicController_listOrders"];
        readonly put?: never;
        /** Group 1 to 10 registered payment IDs under a 12-char Crockford handle */
        readonly post: operations["OrdersAndPublicController_createOrder"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/orders/{handle}": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Read public order view by handle (customer visible to owner only) */
        readonly get: operations["OrdersAndPublicController_getOrder"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/payments": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** List caller merchant payments (OwnerScope + D-175 mode isolated) */
        readonly get: operations["PaymentsController_listPayments"];
        readonly put?: never;
        /** Register a locally-minted v2 payment ID for monitoring and sweeping */
        readonly post: operations["PaymentsController_registerPayment"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/payments/{key}": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Read a payment by canonical ID or 64-hex digest */
        readonly get: operations["PaymentsController_getPayment"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/payments/{key}/prefund": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Request deposit pre-funding (e.g., Solana deposit ATA creation) */
        readonly post: operations["PaymentsController_requestPrefund"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/payments/{key}/recover": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Record a wrong-network EVM transfer from chain receipt (never auto-forwards) */
        readonly post: operations["PaymentsController_recoverWrongNetwork"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/payments/{key}/resolution": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Record or clear manual merchant resolution (with optional refund_tx_hash) */
        readonly post: operations["PaymentsController_setResolution"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/payments/{key}/stream": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Stream live payer projection updates over Server-Sent Events (SSE) */
        readonly get: operations["PaymentsController_streamPayment"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/quotes": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Fiat-to-asset quotes (USD stablecoins 1:1 peg first; 503 rates_unavailable if oracle down) */
        readonly get: operations["OrdersAndPublicController_getQuotes"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/registry": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Return exact loaded registry snapshot bytes with SHA-256 header */
        readonly get: operations["HealthController_getRegistry"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/risk/destination": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Cached, fail-open public threat-intel scam lookup for checkout warning banner (D-160) */
        readonly get: operations["OrdersAndPublicController_checkDestinationRisk"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/transfers": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Look up recorded transfers by (network, tx_hash) without leaking IDs */
        readonly get: operations["PaymentsController_lookupTransfers"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/wallet-invites/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Read a pending staff wallet invite for the signed-in wallet */
        readonly get: operations["MerchantsController_getWalletInvite"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/wallet-invites/{id}/accept": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Accept a pending staff wallet invite with a fresh wallet signature */
        readonly post: operations["MerchantsController_acceptWalletInvite"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/webhook-endpoints": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** List active/verifying/failing/disabled webhook endpoints */
        readonly get: operations["WebhooksController_listEndpoints"];
        readonly put?: never;
        /** Register a merchant webhook endpoint (verifies via relay-dispatched webhook.ping) */
        readonly post: operations["WebhooksController_createEndpoint"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/webhook-endpoints/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        readonly post?: never;
        /** Soft-delete a webhook endpoint and cancel pending deliveries (action signature in headers) */
        readonly delete: operations["WebhooksController_deleteEndpoint"];
        readonly options?: never;
        readonly head?: never;
        /** Update endpoint URL, event types, or envelope version */
        readonly patch: operations["WebhooksController_patchEndpoint"];
        readonly trace?: never;
    };
    readonly "/v2/webhook-endpoints/{id}/enable": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Re-enable a failing or disabled endpoint via relay verification ping */
        readonly post: operations["WebhooksController_enableEndpoint"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/webhook-endpoints/{id}/ping": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Send a test webhook.ping event through the relay outbox */
        readonly post: operations["WebhooksController_sendTestPing"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
};
export type webhooks = {
    readonly "destination.changed": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Owner signed an immediate payout destination add, change, or retire (D-171) */
        readonly post: operations["WebhooksDocsController_destinationChanged"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "payment.confirmed": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Confirmed payment met expected amount (or reusable arrival confirmed) */
        readonly post: operations["WebhooksDocsController_paymentConfirmed"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "payment.deferred": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Finalized sweep merchant leg deferred; funds remain safely at deposit */
        readonly post: operations["WebhooksDocsController_paymentDeferred"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "payment.forwarded": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Finalized sweep merchant leg reached destination */
        readonly post: operations["WebhooksDocsController_paymentForwarded"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "payment.overpaid": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Confirmed total exceeds expected amount */
        readonly post: operations["WebhooksDocsController_paymentOverpaid"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "payment.partial": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Confirmed transfer leaves payment below expected lower bound */
        readonly post: operations["WebhooksDocsController_paymentPartial"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "payment.seen": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** First unconfirmed transfer detected at deposit */
        readonly post: operations["WebhooksDocsController_paymentSeen"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "payment.wrong_asset": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Confirmed transfer of another registry asset arrived at deposit */
        readonly post: operations["WebhooksDocsController_paymentWrongAsset"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "payment.wrong_network": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Confirmed transfer arrived on another network of the same family */
        readonly post: operations["WebhooksDocsController_paymentWrongNetwork"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "webhook.ping": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Endpoint verification or dashboard test ping signed and delivered by relay */
        readonly post: operations["WebhooksDocsController_webhookPing"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
};
export type components = {
    schemas: {
        readonly ApiErrorBodyDto: {
            /** @example invalid_id */
            readonly code: string;
            readonly details?: {
                readonly [key: string]: unknown;
            };
            /** @example The id text mixes upper and lower case. */
            readonly message: string;
            /** @example id */
            readonly param?: string;
            /** @example req_01JF9Q2Z8K3M4N5P6R7S8T9V0W */
            readonly request_id: string;
        };
        readonly ApiErrorEnvelopeDto: {
            readonly error: components["schemas"]["ApiErrorBodyDto"];
        };
        readonly CreateActionChallengeRequestDto: {
            readonly action: string;
            readonly params: {
                readonly [key: string]: unknown;
            };
        };
        readonly CreateApiKeyRequestDto: {
            readonly action_nonce: string;
            readonly action_signature: string;
            readonly name: string;
            readonly scopes: readonly string[];
            readonly test_mode: boolean;
        };
        readonly CreateMerchantRequestDto: {
            readonly alert_email?: string | null;
            readonly display_name: string;
        };
        readonly CreateOrderRequestDto: {
            readonly customer?: {
                readonly [key: string]: unknown;
            };
            readonly due_date?: string;
            readonly fiat?: {
                readonly [key: string]: unknown;
            };
            readonly label?: string;
            readonly line_items?: readonly Record<string, never>[];
            /** @description 1 to 10 registered payment digests or IDs */
            readonly payments: readonly string[];
        };
        readonly CreateSessionRequestDto: {
            /** @enum {string} */
            readonly family: "eip155" | "solana" | "sui";
            readonly message?: string;
            readonly nonce?: string;
            readonly signature: string;
            readonly signed_message?: string;
        };
        readonly CreateWebhookEndpointRequestDto: {
            readonly action_nonce: string;
            readonly action_signature: string;
            /** @example 2 */
            readonly envelope_version?: number;
            readonly types?: readonly string[] | null;
            readonly url: string;
        };
        readonly DestinationChangedWebhookEnvelopeDto: {
            readonly created_at: string;
            readonly data: components["schemas"]["DestinationChangeEventDataDto"];
            /** @example evt_01KDSYWEJRNZNVM0JSY01JJQXD */
            readonly id: string;
            /** @example event */
            readonly object: string;
            /** @example destination.changed */
            readonly type: string;
            /** @example 2 */
            readonly version: number;
        };
        readonly DestinationChangeEventDataDto: {
            readonly change: components["schemas"]["DestinationChangeItemDto"];
            readonly merchant_id: string;
        };
        readonly DestinationChangeItemDto: {
            /** @enum {string} */
            readonly action: "add" | "change" | "retire";
            readonly applied_at: string;
            /** @example eip155 */
            readonly family: string;
            readonly id: string;
            readonly new: string | null;
            readonly old: string | null;
            readonly signed_by: string;
        };
        readonly ForwardLedgerItemDto: {
            readonly asset: string;
            readonly block_time: string;
            readonly destination: string;
            readonly fee_amount: string;
            readonly gross_amount: string;
            readonly net_amount: string;
            readonly network: string;
            readonly payments: readonly components["schemas"]["ForwardPaymentItemDto"][];
            readonly swept_by: string | null;
            readonly tx_hash: string;
        };
        readonly ForwardListResponseDto: {
            readonly data: readonly components["schemas"]["ForwardLedgerItemDto"][];
            readonly next_cursor: string | null;
        };
        readonly ForwardPaymentItemDto: {
            readonly digest: string;
            readonly merchant_reference: string | null;
            readonly ref: string;
        };
        readonly OrderFiatDto: {
            /** @example USD */
            readonly currency: string;
            /** @example 25.00 */
            readonly total: string;
        };
        readonly OrderListResponseDto: {
            readonly data: readonly components["schemas"]["OrderResponseDto"][];
            readonly next_cursor: string | null;
        };
        readonly OrderResponseDto: {
            readonly created_at: string;
            readonly customer?: {
                readonly [key: string]: unknown;
            } | null;
            readonly due_date: string | null;
            readonly fiat: components["schemas"]["OrderFiatDto"] | null;
            /** @example 01H9X3Y5Z7K2 */
            readonly handle: string;
            readonly label: string | null;
            readonly line_items: readonly Record<string, never>[];
            readonly payments: readonly components["schemas"]["PaymentResponseDto"][];
            /** @example https://pay.zkpay.cc/o/01H9X3Y5Z7K2 */
            readonly short_url: string;
            /** @example open */
            readonly status: string;
        };
        readonly PayerSettlementDto: {
            /** @example eip155:8453/erc20:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 */
            readonly asset: string;
            /** @example 2025-12-31T10:23:00Z */
            readonly block_time: string;
            /** @example 500000 */
            readonly fee_amount: string;
            /** @example swept */
            readonly kind: string;
            /** @example 99500000 */
            readonly merchant_amount: string;
            /** @example eip155:8453 */
            readonly network: string;
            /** @example 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 */
            readonly swept_by: string | null;
            /** @example 0x5e1d3a76fbf824220eafc8c79ad578ad2b67d01b0c2425e2ac88d8e1ab5e6e2c */
            readonly tx_hash: string;
        };
        readonly PayerTransferDto: {
            /** @example 100000000 */
            readonly amount: string;
            /** @example eip155:8453/erc20:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 */
            readonly asset: string;
            /** @example 40211455 */
            readonly block_number: string;
            /** @example 2025-12-31T10:22:07Z */
            readonly block_time: string;
            /** @example 12 */
            readonly confirmations: number | null;
            /** @example 12 */
            readonly confirmations_required: number | null;
            /** @example eip155:8453:0x2222222222222222222222222222222222222222 */
            readonly from: string | null;
            /** @example expected */
            readonly match: string;
            /** @example eip155:8453 */
            readonly network: string;
            /** @example log:12 */
            readonly source: string;
            /** @example confirmed */
            readonly status: string;
            /** @example 0x5e1d3a76fbf824220eafc8c79ad578ad2b67d01b0c2425e2ac88d8e1ab5e6e2c */
            readonly tx_hash: string;
        };
        readonly PaymentEventDataDto: {
            readonly payment: components["schemas"]["PaymentEventPaymentDto"];
            readonly settlement?: components["schemas"]["PayerSettlementDto"];
            readonly transfer?: components["schemas"]["PayerTransferDto"];
        };
        readonly PaymentEventPaymentDto: {
            readonly amount: string | null;
            /** @example waiting */
            readonly amount_status: string;
            readonly anchor: string;
            readonly asset: string;
            readonly created_at: string;
            readonly deposit_address: string;
            readonly destination: string;
            readonly destination_retired_at: string | null;
            readonly digest: string;
            readonly exceptions: readonly string[];
            readonly id: string;
            /** @example single */
            readonly kind: string;
            readonly livemode: boolean;
            readonly metadata: {
                readonly [key: string]: string;
            };
            /** @example eip155:8453 */
            readonly network: string;
            readonly order: string | null;
            readonly owner?: components["schemas"]["PaymentOwnerBlockDto"];
            readonly quote_expiry: string | null;
            readonly received: components["schemas"]["ReceivedTotalsDto"];
            readonly redirect_url: string | null;
            /** @example 7W301-Z651K */
            readonly ref: string;
            /** @example eip155/1 */
            readonly scheme: string;
            /** @example 3 */
            readonly sequence: number;
            /** @example none */
            readonly settlement_status: string;
            readonly settlements: readonly components["schemas"]["PayerSettlementDto"][];
            /** @example waiting */
            readonly status: string;
            /** @example 0 */
            readonly tolerance_bps: number;
            readonly transfers: readonly components["schemas"]["PayerTransferDto"][];
            readonly warnings?: readonly Record<string, never>[];
        };
        readonly PaymentListResponseDto: {
            readonly data: readonly components["schemas"]["PaymentResponseDto"][];
            readonly next_cursor: string | null;
        };
        readonly PaymentOwnerBlockDto: {
            /** @example /v2/events?payment=3f0600fcc50ceefd8f341971433bba95c028b157c678c103e8af2fc4e8466437 */
            readonly deliveries_url: string;
            /** @example order-4411 */
            readonly merchant_reference: string | null;
            readonly order_customer: {
                readonly [key: string]: unknown;
            } | null;
            /** @example null */
            readonly refund_tx_hash: string | null;
            /** @example api_key:Ab3dE6gH */
            readonly registered_via: string;
            /** @example null */
            readonly resolution: string | null;
        };
        readonly PaymentResponseDto: {
            readonly amount: string | null;
            /** @example waiting */
            readonly amount_status: string;
            readonly anchor: string;
            readonly asset: string;
            readonly created_at: string;
            readonly deposit_address: string;
            readonly destination: string;
            readonly destination_retired_at: string | null;
            readonly digest: string;
            readonly exceptions: readonly string[];
            readonly id: string;
            /** @example single */
            readonly kind: string;
            readonly livemode: boolean;
            readonly metadata: {
                readonly [key: string]: string;
            };
            /** @example eip155:8453 */
            readonly network: string;
            readonly order: string | null;
            readonly owner?: components["schemas"]["PaymentOwnerBlockDto"];
            readonly quote_expiry: string | null;
            readonly received: components["schemas"]["ReceivedTotalsDto"];
            readonly redirect_url: string | null;
            /** @example 7W301-Z651K */
            readonly ref: string;
            /** @example eip155/1 */
            readonly scheme: string;
            /** @example none */
            readonly settlement_status: string;
            readonly settlements: readonly components["schemas"]["PayerSettlementDto"][];
            /** @example waiting */
            readonly status: string;
            /** @example 0 */
            readonly tolerance_bps: number;
            readonly transfers: readonly components["schemas"]["PayerTransferDto"][];
            readonly warnings?: readonly Record<string, never>[];
        };
        readonly PaymentWebhookEnvelopeDto: {
            /** @example 2025-12-31T10:22:31Z */
            readonly created_at: string;
            readonly data: components["schemas"]["PaymentEventDataDto"];
            /** @example evt_01KDSYWEJRNZNVM0JSY01JJQXD */
            readonly id: string;
            /** @example event */
            readonly object: string;
            /** @example payment.confirmed */
            readonly type: string;
            /** @example 2 */
            readonly version: number;
        };
        readonly ReceivedTotalsDto: {
            /** @example 100000000 */
            readonly confirmed: string;
            /** @example 0 */
            readonly pending: string;
        };
        readonly RegisterPaymentRequestDto: {
            /** @description Deposit address derived locally by caller for mismatch check */
            readonly deposit_address?: string;
            /** @description Canonical bech32m v2 payment ID (zkpay1...) */
            readonly id: string;
            /**
             * @description Payment kind (open enum; known launch values: single, reusable, per_customer)
             * @example single
             */
            readonly kind?: string;
            readonly merchant_reference?: string;
            readonly metadata?: {
                readonly [key: string]: string;
            };
            readonly redirect_url?: string;
            /** @description Anonymous callers only; authenticated accounts register webhook endpoints */
            readonly webhook_url?: string;
        };
        readonly ResolutionRequestDto: {
            readonly refund_tx_hash?: string | null;
            /** @enum {string|null} */
            readonly resolution: "marked_paid" | "refunded" | "ignored" | null;
        };
        readonly ValidateDestinationRequestDto: {
            readonly assets: readonly string[];
            /** @example eip155:8453:0x1111111111111111111111111111111111111111 */
            readonly destination: string;
        };
        readonly WebhookPingEnvelopeDto: {
            readonly created_at: string;
            readonly data: components["schemas"]["WebhookPingEventDataDto"];
            /** @example evt_01KDSYWEJRNZNVM0JSY01JJQXD */
            readonly id: string;
            /** @example event */
            readonly object: string;
            /** @example webhook.ping */
            readonly type: string;
            /** @example 2 */
            readonly version: number;
        };
        readonly WebhookPingEventDataDto: {
            readonly endpoint_id: string;
            readonly merchant_id: string;
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
};
export type $defs = Record<string, never>;
export interface operations {
    readonly OrdersAndPublicController_getSolanaTxMeta: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly digest: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly OrdersAndPublicController_postSolanaTx: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly digest: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly HealthController_livez: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly OrdersAndPublicController_redirectOrder: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly handle: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly OrdersAndPublicController_redirectPayment: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly digest: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly HealthController_readyz: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
            readonly 503: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_listApiKeys: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_createApiKey: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["CreateApiKeyRequestDto"];
            };
        };
        readonly responses: {
            readonly 201: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_revokeApiKey: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly id: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 204: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly AuthController_createActionChallenge: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["CreateActionChallengeRequestDto"];
            };
        };
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly AuthController_getNonce: {
        readonly parameters: {
            readonly query?: {
                readonly address?: string;
                readonly family?: string;
                readonly origin?: string;
            };
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly AuthController_createSession: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["CreateSessionRequestDto"];
            };
        };
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly AuthController_deleteSession: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 204: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_listDestinations: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_setDestination: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 201: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_retireDestination: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly id: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_listDestinationChanges: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly OrdersAndPublicController_validateDest: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ValidateDestinationRequestDto"];
            };
        };
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksController_listEvents: {
        readonly parameters: {
            readonly query?: {
                readonly cursor?: string;
                readonly endpoint?: string;
                readonly limit?: string;
                readonly payment?: string;
                readonly type?: string;
            };
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksController_getEvent: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly id: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksController_resendEvent: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly id: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 202: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly PaymentsController_exportPayments: {
        readonly parameters: {
            readonly query?: {
                readonly format?: "csv" | "json";
                readonly from?: string;
                readonly to?: string;
            };
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly PaymentsController_listForwards: {
        readonly parameters: {
            readonly query?: {
                readonly asset?: string;
                readonly cursor?: string;
                readonly format?: "json" | "csv";
                readonly from?: string;
                readonly limit?: string;
                readonly livemode?: string;
                readonly network?: string;
                readonly to?: string;
            };
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ForwardListResponseDto"];
                };
            };
        };
    };
    readonly OrdersAndPublicController_reportAddressMismatch: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 204: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_getSettings: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_patchSettings: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_createMerchant: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["CreateMerchantRequestDto"];
            };
        };
        readonly responses: {
            readonly 201: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_getMe: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_patchMe: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_completeOnboarding: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 201: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_listWallets: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_inviteWallet: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 201: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_removeWallet: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly id: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 204: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly HealthController_getMinimums: {
        readonly parameters: {
            readonly query?: {
                readonly network?: string;
            };
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly OrdersAndPublicController_listOrders: {
        readonly parameters: {
            readonly query: {
                readonly cursor: string;
                readonly limit: string;
            };
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OrderListResponseDto"];
                };
            };
        };
    };
    readonly OrdersAndPublicController_createOrder: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["CreateOrderRequestDto"];
            };
        };
        readonly responses: {
            readonly 201: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OrderResponseDto"];
                };
            };
        };
    };
    readonly OrdersAndPublicController_getOrder: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly handle: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OrderResponseDto"];
                };
            };
        };
    };
    readonly PaymentsController_listPayments: {
        readonly parameters: {
            readonly query?: {
                readonly asset?: string;
                readonly created_from?: string;
                readonly created_to?: string;
                readonly cursor?: string;
                readonly kind?: string;
                readonly limit?: string;
                readonly livemode?: string;
                readonly merchant_reference?: string;
                readonly network?: string;
                readonly q?: string;
                readonly status?: string;
            };
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PaymentListResponseDto"];
                };
            };
        };
    };
    readonly PaymentsController_registerPayment: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["RegisterPaymentRequestDto"];
            };
        };
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PaymentResponseDto"];
                };
            };
            readonly 201: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PaymentResponseDto"];
                };
            };
        };
    };
    readonly PaymentsController_getPayment: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly key: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PaymentResponseDto"];
                };
            };
        };
    };
    readonly PaymentsController_requestPrefund: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly key: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 201: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly PaymentsController_recoverWrongNetwork: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly key: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly PaymentsController_setResolution: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly key: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ResolutionRequestDto"];
            };
        };
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly PaymentsController_streamPayment: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly key: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly OrdersAndPublicController_getQuotes: {
        readonly parameters: {
            readonly query: {
                readonly amount: string;
                readonly assets: string;
                readonly fiat: string;
            };
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly HealthController_getRegistry: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly OrdersAndPublicController_checkDestinationRisk: {
        readonly parameters: {
            readonly query: {
                readonly address: string;
                readonly family: string;
            };
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly PaymentsController_lookupTransfers: {
        readonly parameters: {
            readonly query: {
                readonly network: string;
                readonly tx_hash: string;
            };
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_getWalletInvite: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly id: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly MerchantsController_acceptWalletInvite: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly id: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 201: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksController_listEndpoints: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksController_createEndpoint: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["CreateWebhookEndpointRequestDto"];
            };
        };
        readonly responses: {
            readonly 201: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksController_deleteEndpoint: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly id: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 204: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksController_patchEndpoint: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly id: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksController_enableEndpoint: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly id: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 201: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksController_sendTestPing: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path: {
                readonly id: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            readonly 202: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksDocsController_destinationChanged: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["DestinationChangedWebhookEnvelopeDto"];
            };
        };
        readonly responses: {
            /** @description Webhook acknowledged */
            readonly 204: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksDocsController_paymentConfirmed: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["PaymentWebhookEnvelopeDto"];
            };
        };
        readonly responses: {
            /** @description Webhook acknowledged */
            readonly 204: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksDocsController_paymentDeferred: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["PaymentWebhookEnvelopeDto"];
            };
        };
        readonly responses: {
            /** @description Webhook acknowledged */
            readonly 204: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksDocsController_paymentForwarded: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["PaymentWebhookEnvelopeDto"];
            };
        };
        readonly responses: {
            /** @description Webhook acknowledged */
            readonly 204: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksDocsController_paymentOverpaid: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["PaymentWebhookEnvelopeDto"];
            };
        };
        readonly responses: {
            /** @description Webhook acknowledged */
            readonly 204: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksDocsController_paymentPartial: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["PaymentWebhookEnvelopeDto"];
            };
        };
        readonly responses: {
            /** @description Webhook acknowledged */
            readonly 204: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksDocsController_paymentSeen: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["PaymentWebhookEnvelopeDto"];
            };
        };
        readonly responses: {
            /** @description Webhook acknowledged */
            readonly 204: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksDocsController_paymentWrongAsset: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["PaymentWebhookEnvelopeDto"];
            };
        };
        readonly responses: {
            /** @description Webhook acknowledged */
            readonly 204: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksDocsController_paymentWrongNetwork: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["PaymentWebhookEnvelopeDto"];
            };
        };
        readonly responses: {
            /** @description Webhook acknowledged */
            readonly 204: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    readonly WebhooksDocsController_webhookPing: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["WebhookPingEnvelopeDto"];
            };
        };
        readonly responses: {
            /** @description Webhook acknowledged */
            readonly 204: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
}
