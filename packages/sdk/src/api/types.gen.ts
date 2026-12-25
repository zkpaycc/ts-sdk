/*
 * AUTO-GENERATED FILE - DO NOT EDIT DIRECTLY.
 * Source: zkpaycc/app@213a941101cf5a8eb510363c5298f4619b59e60a:apps/api/openapi.json
 * SHA-256: c70dab29fd79e1eba0cb7eff4383ba8a25e2bd15edb515bbdda91697f8579e02
 * Generator: tools/gen-openapi-types.ts (openapi-typescript)
 */
export type paths = {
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
    readonly "/readyz": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Readiness probe (Postgres + required migration + Redis) */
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
        /** Exchange a signed CAIP-122 message for a Bearer session token */
        readonly post: operations["AuthController_createSession"];
        /** Log out and revoke the session token */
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
        /** Add or immediately replace a pinned payout destination (owner action signature required) */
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
    readonly "/v2/events": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** List your events with their delivery status */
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
        /** Resend an event with a fresh 72-hour delivery window (owner session only) */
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
        /** Export your payments as CSV or JSON */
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
    readonly "/v2/merchant/settings": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Read how far below the asked amount still counts as paid */
        readonly get: operations["MerchantsController_getSettings"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /** Change how far below the asked amount still counts as paid */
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
        readonly patch?: never;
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
    readonly "/v2/openapi.json": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** This OpenAPI document */
        readonly get: operations["HealthController_getOpenApiDocument"];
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
        /** List your payments. An API key sees only its own mode, live or test */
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
    readonly "/v2/payments/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** Read a payment by canonical payment ID (zkpay1...) */
        readonly get: operations["PaymentsController_getPayment"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/v2/payments/{id}/resolution": {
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
        /** Register a webhook endpoint. zkpay verifies it with a signed webhook.ping */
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
    readonly "/v2/webhook-endpoints/{id}/ping": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** Send a test webhook.ping event. A 2xx answer turns a failing or disabled endpoint back on */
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
        /** The owner signed an add, change or retire of a payout destination. It applies immediately */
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
        /** Endpoint verification, or a test ping from the dashboard */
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
            readonly display_name: string;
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
            readonly fee_amount: string;
            readonly id: string;
            readonly merchant_amount: string;
            readonly ref: string;
            readonly reference_id: string | null;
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
        };
        readonly PaymentListResponseDto: {
            readonly data: readonly components["schemas"]["PaymentResponseDto"][];
            readonly next_cursor: string | null;
        };
        readonly PaymentOwnerBlockDto: {
            /** @example /v2/events?payment=zkpay1... */
            readonly deliveries_url: string;
            /** @example order-4411 */
            readonly reference_id: string | null;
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
            /**
             * @description Send the payer here
             * @example https://pay.zkpay.cc/p/zkpay1...
             */
            readonly checkout_url: string;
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
            /** @description Only on a new payment */
            readonly warnings?: readonly components["schemas"]["PaymentWarningDto"][];
        };
        readonly PaymentWarningDto: {
            /** @example below_sweep_threshold */
            readonly code: string;
            readonly message: string;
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
            readonly metadata?: {
                readonly [key: string]: string;
            };
            readonly redirect_url?: string;
            readonly reference_id?: string;
            /** @description Anonymous callers only; authenticated accounts register webhook endpoints */
            readonly webhook_url?: string;
        };
        readonly ResolutionRequestDto: {
            readonly refund_tx_hash?: string | null;
            /** @enum {string|null} */
            readonly resolution: "marked_paid" | "refunded" | "ignored" | null;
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
            readonly query?: {
                readonly status?: "active" | "retired";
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
    readonly HealthController_getOpenApiDocument: {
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
                readonly network?: string;
                readonly q?: string;
                readonly reference_id?: string;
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
                content: {
                    readonly "application/json": components["schemas"]["PaymentResponseDto"];
                };
            };
            /** @description Not Modified (ETag matches state_version) */
            readonly 304: {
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
                readonly id: string;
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
