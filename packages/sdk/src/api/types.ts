/**
 * API v2 request and response types matching `docs/05-backend/README.md`.
 * Replaced by OpenAPI-generated `types.gen.ts` in `SDK-11` once `app/apps/api/openapi.json` lands.
 */

export interface PaymentTransfer {
  readonly network: string;
  readonly tx_hash: string;
  readonly source: string;
  readonly asset: string;
  readonly amount: string;
  readonly from: string;
  readonly status: string;
  readonly confirmations: number;
  readonly confirmations_required: number;
  readonly block_number: string;
  readonly block_time: string;
  readonly match: string;
}

export interface PaymentSettlement {
  readonly network: string;
  readonly tx_hash: string;
  readonly asset: string;
  readonly merchant_amount: string;
  readonly fee_amount: string;
  readonly kind: string;
  readonly swept_by: string;
  readonly block_time: string;
}

export interface Payment {
  readonly id: string;
  readonly digest: string;
  readonly ref: string;
  readonly scheme: string;
  readonly network: string;
  readonly anchor: string;
  readonly destination: string;
  readonly deposit_address: string;
  readonly asset: string;
  readonly amount: string | null;
  readonly quote_expiry: string | null;
  readonly kind: string;
  readonly livemode: boolean;
  readonly status: string;
  readonly amount_status: string;
  readonly settlement_status: string;
  readonly destination_retired_at: string | null;
  readonly tolerance_bps: number;
  readonly received: {
    readonly confirmed: string;
    readonly pending: string;
  };
  readonly transfers: readonly PaymentTransfer[];
  readonly settlements: readonly PaymentSettlement[];
  readonly exceptions: readonly string[];
  readonly metadata: Readonly<Record<string, string>>;
  readonly redirect_url: string | null;
  readonly order: { readonly handle: string; readonly label?: string | null } | null;
  readonly created_at: string;
  readonly owner?: {
    readonly merchant_id: string;
    readonly merchant_reference: string | null;
    readonly resolution?: string | null;
    readonly refund_tx_hash?: string | null;
  };
}

export interface RegisterPaymentRequest {
  readonly id: string;
  readonly deposit_address: string;
  readonly kind?: string;
  readonly metadata?: Readonly<Record<string, string>>;
  readonly merchant_reference?: string;
  readonly redirect_url?: string;
  readonly webhook_url?: string;
}

export interface CreateOrderRequest {
  readonly digests: readonly string[];
  readonly label?: string;
}

export interface Order {
  readonly handle: string;
  readonly label: string | null;
  readonly checkout_url: string;
  readonly payments: readonly Payment[];
  readonly created_at: string;
}

export interface ListPaymentsResponse {
  readonly data: readonly Payment[];
  readonly next_cursor: string | null;
}

export interface ApiErrorEnvelope {
  readonly error?: {
    readonly code?: string;
    readonly message?: string;
    readonly param?: string;
    readonly request_id?: string;
    readonly details?: Readonly<Record<string, unknown>>;
  };
}
